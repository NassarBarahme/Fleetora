/**
 * OD-84 / OD-85 (platform/company-access-hardening): suspending a company
 * revokes all of its pending staff, driver and merchant invitations, and
 * deactivating a company administrator revokes the pending invitations that
 * administrator issued. Each revocation is audited in the invitation type's
 * access-event log; reactivation never restores a revoked invitation.
 *
 * The fake ORM below applies plain-object filters (company, issuer, id) and
 * ignores predicate filters (accepted/revoked/expired); those are covered on
 * PostgreSQL by the companies and staff integration specs.
 */
import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import postgres from '@prisma/orm-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../prisma/generated/contract.d';
import contractJson from '../../prisma/generated/contract.json' with { type: 'json' };
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import type { PlatformRepository } from '../platform/platform.repository.js';
import { StaffRepository } from '../staff/staff.repository.js';
import { CompaniesRepository } from './companies.repository.js';

const raw = postgres<Contract>({ contractJson }).raw;
const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY = '22222222-2222-4222-8222-222222222222';
const PLATFORM_ACTOR = 'platform-staff';
const ADMIN = 'admin-a';
const OTHER_ADMIN = 'admin-b';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** In-memory ORM that applies plain-object filters and records every write. */
function recordingDb(tables: Tables) {
  const updates: { model: string; where: Row[]; data: Row }[] = [];
  const created: { model: string; data: Row }[] = [];
  const query = (model: string, filters: Row[] = []): Row => {
    const matches = () =>
      (tables[model] ?? []).filter((row) =>
        filters.every((filter) =>
          Object.entries(filter).every(([key, value]) => row[key] === value),
        ),
      );
    const q: Row = {
      where: (filter: unknown) =>
        query(model, typeof filter === 'function' ? filters : [...filters, filter as Row]),
      select: () => q,
      include: () => q,
      orderBy: () => q,
      limit: () => q,
      first: async () => matches()[0] ?? null,
      all: async () => matches(),
      update: async (data: Row) => {
        const rows = matches();
        for (const row of rows) Object.assign(row, data);
        updates.push({ model, where: filters, data });
        return rows[0] ?? null;
      },
      create: async (data: Row) => {
        const row = { id: `created-${created.length}`, ...data };
        created.push({ model, data });
        (tables[model] ??= []).push(row);
        return row;
      },
    };
    return q;
  };
  const orm = new Proxy({}, { get: (_t, model: string) => query(model) });
  const tx = { execute: async () => 1, orm: { public: orm } };
  const db = {
    raw,
    orm: { public: orm },
    transaction: async (operation: (t: typeof tx) => unknown) => operation(tx),
  };
  const prisma = new Proxy(
    {},
    { get: (_t, key: string) => (key === 'db' ? db : query(key)) },
  ) as unknown as PrismaService;
  return { prisma, updates, created, tables };
}

const future = () => Temporal.Now.instant().add({ hours: 24 });
const pending = (issuedById: string) => ({
  acceptedAt: null,
  revokedAt: null,
  expiresAt: future(),
  issuedById,
  companyId: COMPANY_ID,
});

function invitations(): Tables {
  return {
    StaffInvitation: [
      { id: 'staff-a', role: 'OPERATIONS', email: 'ops@example.invalid', revokedById: null, ...pending(ADMIN) },
      { id: 'staff-b', role: 'ACCOUNTANT', email: 'acc@example.invalid', revokedById: null, ...pending(OTHER_ADMIN) },
      { id: 'staff-other-company', role: 'OPERATIONS', email: 'x@example.invalid', revokedById: null, ...pending(ADMIN), companyId: OTHER_COMPANY },
    ],
    DriverInvitation: [
      { id: 'driver-a', workerId: 'worker-1', phone: '+970599000001', ...pending(ADMIN) },
      { id: 'driver-b', workerId: 'worker-2', phone: '+970599000002', ...pending(OTHER_ADMIN) },
    ],
    MerchantInvitation: [
      { id: 'merchant-a', merchantId: 'merchant-1', role: 'OWNER', email: 'm@example.invalid', ...pending(ADMIN) },
      { id: 'merchant-b', merchantId: 'merchant-2', role: 'OWNER', email: 'n@example.invalid', ...pending(OTHER_ADMIN) },
    ],
  };
}

const revoked = (tables: Tables, model: string) =>
  (tables[model] ?? []).filter((row) => row.revokedAt).map((row) => row.id).sort();
const events = (created: { model: string; data: Row }[], model: string) =>
  created.filter((entry) => entry.model === model).map((entry) => entry.data);

describe('OD-84 suspension revokes pending company invitations', () => {
  const platformActor: TokenPayload = {
    sub: PLATFORM_ACTOR,
    email: 'platform@example.invalid',
    role: 'PLATFORM_ADMIN',
    orgId: '',
  };
  const platform = { identity: async () => ({}) } as unknown as PlatformRepository;
  const setup = (suspended: boolean) => {
    const tables: Tables = {
      ...invitations(),
      Company: [{
        id: COMPANY_ID, name: 'Company A', phone: null, address: null,
        approvalStatus: 'ACTIVE', suspended, rejectionReason: null, currency: 'ILS',
        platformPlanVersionId: 'plan', primaryAdminId: ADMIN, revision: 4, accessVersion: 2,
        createdAt: Temporal.Now.instant(), updatedAt: Temporal.Now.instant(),
      }],
    };
    const db = recordingDb(tables);
    return { ...db, repository: new CompaniesRepository(db.prisma, platform) };
  };

  it('revokes every pending staff, driver and merchant invitation of the company and audits each', async () => {
    const { repository, tables, created } = setup(false);
    await repository.transition(platformActor, COMPANY_ID, { action: 'suspend', revision: 4, reason: 'Security' });
    expect(revoked(tables, 'StaffInvitation')).toEqual(['staff-a', 'staff-b']);
    expect(revoked(tables, 'DriverInvitation')).toEqual(['driver-a', 'driver-b']);
    expect(revoked(tables, 'MerchantInvitation')).toEqual(['merchant-a', 'merchant-b']);
    expect(tables.StaffInvitation.find((row) => row.id === 'staff-a')?.revokedById).toBe(PLATFORM_ACTOR);
    expect(events(created, 'StaffAccessEvent')).toEqual([
      { companyId: COMPANY_ID, actorId: PLATFORM_ACTOR, subjectId: 'staff-a', action: 'STAFF_INVITATION_REVOKED', details: { invitationId: 'staff-a', role: 'OPERATIONS', reason: 'COMPANY_SUSPENDED' } },
      { companyId: COMPANY_ID, actorId: PLATFORM_ACTOR, subjectId: 'staff-b', action: 'STAFF_INVITATION_REVOKED', details: { invitationId: 'staff-b', role: 'ACCOUNTANT', reason: 'COMPANY_SUSPENDED' } },
    ]);
    expect(events(created, 'DriverAccessEvent')).toEqual([
      { companyId: COMPANY_ID, workerId: 'worker-1', actorId: PLATFORM_ACTOR, action: 'DRIVER_INVITATION_REVOKED', details: { invitationId: 'driver-a', reason: 'COMPANY_SUSPENDED' } },
      { companyId: COMPANY_ID, workerId: 'worker-2', actorId: PLATFORM_ACTOR, action: 'DRIVER_INVITATION_REVOKED', details: { invitationId: 'driver-b', reason: 'COMPANY_SUSPENDED' } },
    ]);
    expect(events(created, 'MerchantAccessEvent')).toEqual([
      { companyId: COMPANY_ID, merchantId: 'merchant-1', actorId: PLATFORM_ACTOR, action: 'INVITATION_REVOKED', details: { invitationId: 'merchant-a', reason: 'COMPANY_SUSPENDED' } },
      { companyId: COMPANY_ID, merchantId: 'merchant-2', actorId: PLATFORM_ACTOR, action: 'INVITATION_REVOKED', details: { invitationId: 'merchant-b', reason: 'COMPANY_SUSPENDED' } },
    ]);
  });

  it('never touches another company invitation', async () => {
    const { repository, tables } = setup(false);
    await repository.transition(platformActor, COMPANY_ID, { action: 'suspend', revision: 4, reason: 'Security' });
    expect(tables.StaffInvitation.find((row) => row.id === 'staff-other-company')?.revokedAt).toBeNull();
  });

  it('reactivation leaves revoked invitations revoked and writes no invitation change', async () => {
    const { repository, tables, updates, created } = setup(false);
    await repository.transition(platformActor, COMPANY_ID, { action: 'suspend', revision: 4, reason: 'Security' });
    const afterSuspension = updates.length;
    const eventsAfterSuspension = created.length;
    await repository.transition(platformActor, COMPANY_ID, { action: 'reactivate', revision: 5 });
    const later = updates.slice(afterSuspension).map((entry) => entry.model);
    expect(later).not.toContain('StaffInvitation');
    expect(later).not.toContain('DriverInvitation');
    expect(later).not.toContain('MerchantInvitation');
    expect(created.slice(eventsAfterSuspension).map((entry) => entry.model)).toEqual(['CompanyAccessEvent']);
    expect(revoked(tables, 'StaffInvitation')).toEqual(['staff-a', 'staff-b']);
    expect(revoked(tables, 'DriverInvitation')).toEqual(['driver-a', 'driver-b']);
    expect(revoked(tables, 'MerchantInvitation')).toEqual(['merchant-a', 'merchant-b']);
  });
});

describe('OD-85 deactivating a company administrator revokes their pending invitations', () => {
  const actor: TokenPayload = {
    sub: OTHER_ADMIN,
    email: 'b@example.invalid',
    role: 'COMPANY_ADMIN',
    orgId: COMPANY_ID,
    companyVersion: 0,
  };
  const user = (id: string, role = 'COMPANY_ADMIN') => ({
    id, role, companyId: COMPANY_ID, isActive: true, isEmailVerified: true,
    fullName: id, email: `${id}@example.invalid`,
  });
  const setup = (memberRole = 'COMPANY_ADMIN') => {
    const tables: Tables = {
      ...invitations(),
      Company: [{ id: COMPANY_ID, approvalStatus: 'ACTIVE', suspended: false, accessVersion: 0 }],
      User: [user(OTHER_ADMIN), user(ADMIN, memberRole)],
    };
    const db = recordingDb(tables);
    return { ...db, repository: new StaffRepository(db.prisma) };
  };

  it("revokes only the deactivated administrator's invitations and audits each", async () => {
    const { repository, tables, created } = setup();
    await expect(repository.setActive(actor, ADMIN, false)).resolves.toMatchObject({ id: ADMIN, isActive: false });
    expect(revoked(tables, 'StaffInvitation')).toEqual(['staff-a']);
    expect(revoked(tables, 'DriverInvitation')).toEqual(['driver-a']);
    expect(revoked(tables, 'MerchantInvitation')).toEqual(['merchant-a']);
    expect(tables.StaffInvitation.find((row) => row.id === 'staff-a')?.revokedById).toBe(OTHER_ADMIN);
    const reasons = created
      .filter((entry) => entry.model !== 'StaffAccessEvent' || entry.data.action === 'STAFF_INVITATION_REVOKED')
      .map((entry) => [entry.model, (entry.data.details as Row).invitationId, (entry.data.details as Row).reason, entry.data.actorId]);
    expect(reasons).toEqual([
      ['StaffAccessEvent', 'staff-a', 'ISSUER_DEACTIVATED', OTHER_ADMIN],
      ['DriverAccessEvent', 'driver-a', 'ISSUER_DEACTIVATED', OTHER_ADMIN],
      ['MerchantAccessEvent', 'merchant-a', 'ISSUER_DEACTIVATED', OTHER_ADMIN],
    ]);
  });

  it('leaves invitations untouched when a non-administrator is deactivated or an administrator is reactivated', async () => {
    const staff = setup('OPERATIONS');
    await staff.repository.setActive(actor, ADMIN, false);
    expect(revoked(staff.tables, 'StaffInvitation')).toEqual([]);
    const reactivated = setup();
    reactivated.tables.User[1].isActive = false;
    await reactivated.repository.setActive(actor, ADMIN, true);
    expect(revoked(reactivated.tables, 'StaffInvitation')).toEqual([]);
    expect(revoked(reactivated.tables, 'DriverInvitation')).toEqual([]);
    expect(revoked(reactivated.tables, 'MerchantInvitation')).toEqual([]);
  });
});
