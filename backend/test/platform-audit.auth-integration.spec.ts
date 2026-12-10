import 'temporal-polyfill/full/global';
import {
  Global,
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { PlatformModule } from '../src/modules/platform/platform.module.js';
import { PlatformPlansModule } from '../src/modules/platform-plans/platform-plans.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { PlatformService } from '../src/modules/platform/platform.service.js';
import { PlatformAuditModule } from '../src/modules/platform-audit/platform-audit.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteAllPlatformIdentityRows } from './platform-identity-cleanup.js';

const mail = {
  sendInvitationEmail: vi.fn(async (_input: { to: string; url: string }) => undefined),
  sendVerificationEmail: vi.fn(async () => undefined),
};
class SubscriptionTestMailModule {}
Global()(SubscriptionTestMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(SubscriptionTestMailModule);

const basic = { nameAr: 'الأساسية', nameEn: 'Basic', maxDrivers: 5, maxStaffUsers: 3, maxMerchants: 20, maxParcelsPerMonth: 1000 };

describe('BR-053/OD-80 platform audit log on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const config = new ConfigService({
    FRONTEND_URL: 'https://example.invalid',
    NODE_ENV: 'test',
    SALT_ROUNDS: 4,
    ACCESS_TOKEN_SECRET: 'subscriptions-access-test-secret-only',
    REFRESH_TOKEN_SECRET: 'subscriptions-refresh-test-secret-only',
  });
  const jwt = new JwtService({ secret: 'subscriptions-access-test-secret-only' });
  const password = 'SubsPass1';
  let prisma: PrismaService, app: INestApplication, platform: PlatformService, owner: string;
  const companies: string[] = [], users: string[] = [], plans: string[] = [];
  // Addresses are shown in audit details (OD-80); keep them unlike internal UUIDs so the no-identifier check stays meaningful.
  const email = () => `audit-${randomUUID().replaceAll('-', '')}@example.invalid`;
  const api = () => request(app.getHttpServer());
  const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token = owner) =>
    api()[method](path).auth(token, { type: 'bearer' });
  const login = async (address: string) =>
    (await api().post('/auth/signin').send({ email: address, password }).expect(200)).body.data.accessToken as string;
  const orm = () => prisma.db.orm.public;

  async function createPlan(body: Record<string, unknown> = basic) {
    const response = await call('post', '/platform/plans').send(body).expect(201);
    plans.push(response.body.data.plan.id);
    return response.body.data.plan as { id: string; versionId: string; revision: number };
  }
  async function signup(name = 'Subscription company') {
    const address = email();
    const response = await api().post('/auth/signup').send({ name, email: address, password, currency: 'JOD' }).expect(201);
    const user = await prisma.User.where({ id: response.body.data.userId }).first();
    if (!user?.companyId) throw new Error('Missing signup fixture');
    companies.push(user.companyId);
    users.push(user.id);
    await prisma.User.where({ id: user.id }).update({ isEmailVerified: true });
    return { id: user.companyId, userId: user.id, token: await login(address) };
  }
  async function approved() {
    const company = await signup();
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'approve', revision: 1 }).expect(201);
    return company;
  }
  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies.splice(0)) {
      await prisma.Company.where({ id: companyId }).update({ primaryAdminId: null });
      await orm().CompanyAdminInvitation.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().CompanyPlanAssignment.where({ companyId }).deleteAll();
      await orm().CompanyLimitException.where({ companyId }).deleteAll();
      await orm().CompanyPayment.where({ companyId }).deleteAll();
      await prisma.Shipment.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().Worker.where({ companyId }).deleteAll();
      await orm().CompanyHeadquarters.where({ companyId }).deleteAll();
      await prisma.User.where({ companyId }).deleteAll();
      await prisma.Company.where({ id: companyId }).delete();
    }
    for (const planId of plans.splice(0)) {
      await orm().PlatformPlanEvent.where({ planId }).deleteAll();
      await orm().PlatformPlanVersion.where({ planId }).deleteAll();
      await orm().PlatformPlan.where({ id: planId }).deleteAll();
    }
    await deleteAllPlatformIdentityRows(prisma);
    for (const id of users.splice(0)) await prisma.User.where({ id }).deleteAll();
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule, SubscriptionTestMailModule, AuthModule, PlatformModule, PlatformPlansModule, CompaniesModule, PlatformAuditModule,
      ],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0, '127.0.0.1');
    platform = module.get(PlatformService);
  }, 30000);
  beforeEach(async () => {
    await cleanup();
    mail.sendInvitationEmail.mockClear();
    const address = email();
    await platform.bootstrap(address);
    await api().post('/platform/invitations/accept')
      .send({ token: tokenOf(mail.sendInvitationEmail.mock.calls.at(-1)![0].url), name: 'Owner', password }).expect(201);
    const user = await prisma.User.where({ email: address }).first();
    if (!user) throw new Error('Missing owner');
    users.push(user.id);
    owner = await login(address);
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  const UUID = /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i;
  const ownerId = () => (jwt.decode(owner) as { sub: string }).sub;
  type Entry = {
    at: string; type: string; action: string; reason: string | null;
    actor: { id: string; name: string | null } | null; company: { id: string; name: string | null } | null;
    details: Record<string, unknown>;
  };
  const read = async (query: Record<string, string | number> = {}, token = owner) => {
    const params = new URLSearchParams(Object.entries({ pageSize: 100, ...query }).map(([key, value]) => [key, String(value)]));
    return (await call('get', `/platform/audit?${params}`, token).expect(200)).body.data as { items: Entry[]; total: number; page: number; pageSize: number; hasNext: boolean };
  };
  const base = (id: string) => `/platform/companies/${id}/subscription`;

  it('OD-55 only a provisioned SUPER_ADMIN reads the log; it has no write routes', async () => {
    for (const path of ['/platform/audit', '/platform/audit/actors', '/platform/audit/export']) await api().get(path).expect(401);
    const company = await signup();
    await call('get', '/platform/audit', company.token).expect(403);
    await call('get', '/platform/audit/actors', company.token).expect(403);
    await call('get', '/platform/audit/export', company.token).expect(403);
    const forged = jwt.sign({ sub: company.userId, role: 'PLATFORM_ADMIN', orgId: '', typ: 'access' });
    await call('get', '/platform/audit', forged).expect(403);
    for (const method of ['post', 'put', 'patch', 'delete'] as const)
      for (const path of ['/platform/audit', `/platform/audit/${randomUUID()}`])
        await api()[method](path).auth(owner, { type: 'bearer' }).send({}).expect(404);
  });

  it('BR-053/OD-80 records every platform action with readable fields, newest first, without company-user events or raw data', async () => {
    const plan = await createPlan();
    const versioned = (await call('post', `/platform/plans/${plan.id}/versions`).send({ ...basic, maxDrivers: 8, revision: plan.revision }).expect(201)).body.data.plan;
    const company = await signup('شركة التدقيق');
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'approve', revision: 1 }).expect(201);
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'suspend', reason: 'Security review', revision: 2 }).expect(201);
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'reactivate', revision: 3 }).expect(201);
    await call('post', `${base(company.id)}/assignments`).send({ planId: plan.id, endsOn: '2099-12-31', reason: 'Annual renewal', expectedSequence: 1 }).expect(201);
    const exception = (await call('post', `${base(company.id)}/exceptions`).send({ limitKey: 'maxDrivers', value: 12, reason: 'Ramadan peak' }).expect(201)).body.data.exception;
    await call('post', `${base(company.id)}/exceptions/${exception.id}/remove`).send({ revision: exception.revision }).expect(201);
    const payment = (await call('post', `${base(company.id)}/payments`).send({ periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '150.250', currency: 'JOD', note: 'Bank transfer' }).expect(201)).body.data.payment;
    await call('post', `${base(company.id)}/payments/${payment.id}/void`).send({ revision: payment.revision, reason: 'Duplicate entry' }).expect(201);
    await call('post', `/platform/plans/${plan.id}/archive`).send({ revision: versioned.revision }).expect(201);
    const created = (await call('post', '/platform/companies').send({ name: 'Platform created', currency: 'ILS', adminName: 'Admin', adminEmail: email() }).expect(201)).body.data.company;
    companies.push(created.id);
    await call('post', `/platform/companies/${created.id}/admin-invitation`).send({}).expect(201);
    const second = email();
    const issued = (await call('post', '/platform/invitations').send({ email: second }).expect(201)).body.data;
    await api().post('/platform/invitations/accept').send({ token: tokenOf(issued.activationUrl), name: 'Rana Staff', password }).expect(201);
    const member = await prisma.User.where({ email: second }).first();
    if (!member) throw new Error('Missing member');
    users.push(member.id);
    await call('patch', `/platform/staff/${member.id}`).send({ active: false }).expect(200);
    const revoked = email();
    const pending = (await call('post', '/platform/invitations').send({ email: revoked }).expect(201)).body.data;
    await call('delete', `/platform/invitations/${pending.id}`).expect(200);

    const log = await read();
    const mine = log.items.filter((entry) => !entry.company || entry.company.id === company.id || entry.company.id === created.id);
    expect(new Set(mine.map((entry) => entry.action))).toEqual(new Set([
      'COMPANY_APPROVED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED', 'COMPANY_CREATED', 'COMPANY_ADMIN_INVITED',
      'PLAN_ASSIGNED', 'LIMIT_EXCEPTION_ADDED', 'LIMIT_EXCEPTION_REMOVED', 'PAYMENT_RECORDED', 'PAYMENT_VOIDED',
      'PLAN_CREATED', 'PLAN_VERSIONED', 'PLAN_ARCHIVED',
      'PLATFORM_BOOTSTRAP_ISSUED', 'PLATFORM_INVITATION_ISSUED', 'PLATFORM_INVITATION_ACCEPTED', 'PLATFORM_INVITATION_REVOKED', 'PLATFORM_STAFF_CHANGED',
    ]));
    expect(log.items.map((entry) => entry.action)).not.toContain('COMPANY_REGISTRATION_REQUESTED');
    expect(log.items.map((entry) => entry.at)).toEqual(log.items.map((entry) => entry.at).sort().reverse());
    const find = (action: string) => mine.find((entry) => entry.action === action)!;
    expect(find('COMPANY_SUSPENDED')).toMatchObject({
      type: 'COMPANY_STATUS', reason: 'Security review', actor: { id: ownerId(), name: 'Owner' },
      company: { id: company.id, name: "شركة التدقيق's Company" }, details: { status: { from: 'ACTIVE', to: 'SUSPENDED' } },
    });
    expect(find('PLAN_ASSIGNED')).toMatchObject({
      type: 'SUBSCRIPTION', reason: 'Annual renewal',
      details: { previousPlan: { nameEn: 'Legacy' }, plan: { nameEn: 'Basic', version: 2 }, period: { to: '2099-12-31' } },
    });
    expect(find('LIMIT_EXCEPTION_ADDED')).toMatchObject({ reason: 'Ramadan peak', details: { limit: { key: 'maxDrivers', value: 12 } } });
    expect(find('LIMIT_EXCEPTION_REMOVED')).toMatchObject({ reason: null, details: { limit: { key: 'maxDrivers', value: 12 } } });
    expect(find('PAYMENT_VOIDED')).toMatchObject({ reason: 'Duplicate entry', details: { payment: { amount: '150.250', currency: 'JOD', note: 'Bank transfer' }, period: { from: '2026-12-01', to: '2026-12-31' } } });
    expect(find('PLAN_ARCHIVED')).toMatchObject({ type: 'PLANS', company: null, details: { plan: { nameEn: 'Basic', version: 2 } } });
    expect(find('PLATFORM_BOOTSTRAP_ISSUED')).toMatchObject({ actor: null, type: 'TEAM' });
    expect(find('PLATFORM_INVITATION_REVOKED').details).toEqual({ member: { name: null, email: revoked } });
    expect(find('PLATFORM_STAFF_CHANGED').details).toEqual({ member: { name: 'Rana Staff', email: null }, active: false });
    for (const entry of log.items) {
      const { actor, company: linked, ...rest } = entry;
      expect(JSON.stringify(rest)).not.toMatch(UUID);
      expect(Object.keys(entry).sort()).toEqual(['action', 'actor', 'at', 'company', 'details', 'reason', 'type']);
      expect([actor, linked].every((ref) => ref === null || Object.keys(ref).sort().join() === 'id,name')).toBe(true);
    }
    expect(JSON.stringify(log)).not.toMatch(/OD-\d|tokenHash|exceptionId|paymentId|VersionId|primaryAdminId|password/);
  });

  it('BR-053 filters by actor, type, company, Asia/Hebron day and search with matching totals and pages', async () => {
    const a = await approved(), b = await approved();
    await prisma.Company.where({ id: a.id }).update({ name: 'أَحْـمد للنقل' });
    for (const period of ['2026-10-01', '2026-11-01'])
      await call('post', `${base(a.id)}/payments`).send({ periodFrom: period, periodTo: period, amount: '5.000', currency: 'JOD' }).expect(201);
    expect(await read({ companyId: a.id })).toMatchObject({ total: 3 });
    expect((await read({ companyId: a.id, type: 'PAYMENTS' })).items.map((entry) => entry.action)).toEqual(['PAYMENT_RECORDED', 'PAYMENT_RECORDED']);
    expect(await read({ companyId: b.id, type: 'PAYMENTS' })).toMatchObject({ total: 0, items: [] });
    expect(await read({ companyId: a.id, actorId: ownerId() })).toMatchObject({ total: 3 });
    expect(await read({ companyId: a.id, actorId: a.userId })).toMatchObject({ total: 0 });
    const search = await read({ search: 'احمد', type: 'COMPANY_STATUS' });
    expect(search.items.map((entry) => entry.company?.id)).toEqual([a.id]);
    const first = await read({ companyId: a.id, pageSize: 2, page: 1 }), second = await read({ companyId: a.id, pageSize: 2, page: 2 });
    expect([first.total, first.items.length, first.hasNext, second.items.length, second.hasNext]).toEqual([3, 2, true, 1, false]);
    expect([...first.items, ...second.items].map((entry) => entry.at)).toEqual((await read({ companyId: a.id })).items.map((entry) => entry.at));
    // Asia/Hebron days (OD-29): 2026-03-31T21:00Z is already 1 April in Hebron (UTC+3).
    for (const createdAt of ['2026-03-31T20:59:59Z', '2026-03-31T21:00:00Z'])
      await orm().CompanyAccessEvent.create({ companyId: b.id, actorId: ownerId(), action: 'COMPANY_REACTIVATED', details: { previousSuspended: true }, createdAt: Temporal.Instant.from(createdAt) });
    expect(await read({ companyId: b.id, from: '2026-03-31', to: '2026-03-31' })).toMatchObject({ total: 1, items: [{ at: '2026-03-31T20:59:59.000Z' }] });
    expect(await read({ companyId: b.id, from: '2026-04-01', to: '2026-04-01' })).toMatchObject({ total: 1, items: [{ at: '2026-03-31T21:00:00.000Z' }] });
    for (const query of [{ type: 'PROFILE' }, { from: '2026-04-02', to: '2026-04-01' }, { actorId: 'owner' }, { pageSize: 101 }])
      await call('get', `/platform/audit?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`).expect(400);
  });

  it('BR-053 lists events that share one timestamp in the order they were written, newest first', async () => {
    const company = await signup('Same instant company');
    await orm().CompanyAccessEvent.where({ companyId: company.id }).deleteAll();
    const sameInstant = Temporal.Instant.from('2026-12-01T10:00:00.123456Z');
    const written = ['COMPANY_APPROVED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED', 'COMPANY_SUSPENDED'];
    for (const action of written)
      await orm().CompanyAccessEvent.create({ companyId: company.id, actorId: ownerId(), action, details: {}, createdAt: sameInstant });
    const expected = [...written].reverse();
    expect((await read({ companyId: company.id })).items.map((entry) => entry.action)).toEqual(expected);
    const first = await read({ companyId: company.id, pageSize: 4, page: 1 }), second = await read({ companyId: company.id, pageSize: 4, page: 2 });
    expect([...first.items, ...second.items].map((entry) => entry.action)).toEqual(expected);
  });

  it('FR-PL-04 the CSV export is SUPER_ADMIN only, follows the list filters, neutralises formulas and exposes no identifiers', async () => {
    const a = await approved(), b = await approved();
    await prisma.Company.where({ id: a.id }).update({ name: '=HYPERLINK("http://evil.invalid")' });
    await call('post', `${base(a.id)}/payments`).send({ periodFrom: '2026-10-01', periodTo: '2026-10-01', amount: '5.000', currency: 'JOD' }).expect(201);
    const exported = async (query: Record<string, string> = {}) =>
      (await call('get', `/platform/audit/export?${new URLSearchParams(query)}`).expect(200)).body.data as { filename: string; csv: string; rowCount: number; total: number; truncated: boolean };
    const all = await exported();
    expect(all.filename).toBe('fleetora-audit-log.csv');
    expect(all.csv.startsWith('﻿')).toBe(true);
    expect(all.truncated).toBe(false);
    expect(all.rowCount).toBe((await read({})).total);
    expect(all.csv).toContain("'=HYPERLINK");
    expect(all.csv).not.toContain(a.id);
    expect(all.csv).not.toContain(a.userId);
    const filtered = await exported({ companyId: b.id });
    expect(filtered.rowCount).toBe((await read({ companyId: b.id })).total);
    expect(filtered.csv).not.toContain('HYPERLINK');
    const payments = await exported({ type: 'PAYMENTS' });
    expect(payments.rowCount).toBe((await read({ type: 'PAYMENTS' })).total);
    expect(payments.csv).toContain('PAYMENT_RECORDED');
    expect(payments.csv).not.toContain('COMPANY_APPROVED');
    for (const query of [{ type: 'PROFILE' }, { pageSize: '5' }, { actorId: 'owner' }] as Record<string, string>[])
      await call('get', `/platform/audit/export?${new URLSearchParams(query)}`).expect(400);
  });

  it('UX-01 actor picker returns platform team members only', async () => {
    const company = await signup();
    const found = (await call('get', '/platform/audit/actors?search=own').expect(200)).body.data.items;
    expect(found).toContainEqual({ id: ownerId(), name: 'Owner' });
    expect(found.map((item: { id: string }) => item.id)).not.toContain(company.userId);
    expect((await call('get', `/platform/audit/actors?id=${ownerId()}`).expect(200)).body.data.items).toEqual([{ id: ownerId(), name: 'Owner' }]);
    expect((await call('get', `/platform/audit/actors?id=${company.userId}`).expect(200)).body.data.items).toEqual([]);
  });
});
