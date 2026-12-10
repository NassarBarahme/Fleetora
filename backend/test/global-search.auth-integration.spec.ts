import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { GlobalSearchRepository } from '../src/modules/parcels/global-search.repository.js';
import { RequestCountsRepository } from '../src/modules/merchant-portal/request-counts.repository.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { Temporal } from 'temporal-polyfill';

// OD-220: grouped global search and the pending-request count, against disposable PostgreSQL.
const companyId = 'a1111111-1111-4111-8111-111111111111';
const otherCompanyId = 'a2222222-2222-4222-8222-222222222222';
const id = (n: number) => `a3333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const adminId = id(1), operationsId = id(2), accountantId = id(3), warehouseId = id(4), otherAdminId = id(5), merchantUserId = id(6);
type Role = TokenPayload['role'];
const as = (sub: string, role: string, orgId: string = companyId): TokenPayload => ({ sub, orgId, role, email: `${sub}@example.invalid` }) as TokenPayload;
const admin = as(adminId, 'COMPANY_ADMIN');
const operations = as(operationsId, 'OPERATIONS');
const accountant = as(accountantId, 'ACCOUNTANT');
const warehouse = as(warehouseId, 'WAREHOUSE');
const otherAdmin = as(otherAdminId, 'COMPANY_ADMIN', otherCompanyId);

describe('global search and request counts against disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  let search: GlobalSearchRepository;
  let counts: RequestCountsRepository;
  const orm = () => prisma.db.orm.public;

  async function cleanup() {
    guard.assertVerified();
    for (const company of [companyId, otherCompanyId]) {
      await orm().MerchantParcelRequest.where({ companyId: company }).deleteAll();
      await orm().MerchantSettlementRequest.where({ companyId: company }).deleteAll();
      await prisma.Shipment.where({ companyId: company }).deleteAll();
      await orm().Merchant.where({ companyId: company }).deleteAll();
      await prisma.Worker.where({ companyId: company }).deleteAll();
      await prisma.User.where({ companyId: company }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: company });
      await prisma.Company.where({ id: company }).delete();
    }
  }
  async function user(userId: string, company: string, role: Extract<Role, 'COMPANY_ADMIN' | 'OPERATIONS' | 'ACCOUNTANT' | 'WAREHOUSE'>) {
    await prisma.User.create({
      id: userId, companyId: company, role, fullName: `Fictional ${role}`, email: `${userId}@example.invalid`,
      password: await bcrypt.hash(randomBytes(16).toString('hex'), 4), isActive: true, isEmailVerified: true,
    });
  }
  const merchant = (company: string, name: string, phone = '0591000000') => orm().Merchant.create({
    companyId: company, name, contactName: 'Owner', phone, pickupAddress: 'Pickup address', city: 'Nablus',
    currency: 'ILS', deliveryFeeMinor: 200n, returnFeeMinor: 100n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true, active: true,
  });
  const parcel = (company: string, requestedBy: string, trackingNumber: string, recipientPhone: string, merchantId?: string, createdAt?: Temporal.Instant) =>
    prisma.Shipment.create({ companyId: company, requestedBy, merchantId, destination: 'Fictional destination', status: 'CREATED', custody: 'MERCHANT', trackingNumber, recipientName: 'Fictional recipient', recipientPhone, ...(createdAt ? { createdAt } : {}) });

  beforeAll(async () => {
    prisma = new PrismaService();
    search = new GlobalSearchRepository(prisma);
    counts = new RequestCountsRepository(prisma);
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    await cleanup();
    for (const company of [companyId, otherCompanyId]) await prisma.Company.create({ id: company, name: 'Fictional search test', plan: 'TRIAL', suspended: false });
    await user(adminId, companyId, 'COMPANY_ADMIN');
    await user(operationsId, companyId, 'OPERATIONS');
    await user(accountantId, companyId, 'ACCOUNTANT');
    await user(warehouseId, companyId, 'WAREHOUSE');
    await user(otherAdminId, otherCompanyId, 'COMPANY_ADMIN');
  });
  afterAll(async () => {
    await guard.teardown(async () => { await guard.verify(() => readAuthPostgresIdentity(prisma)); await cleanup(); }, async () => { await prisma?.db.close(); });
  });

  async function seed() {
    const alpha = await merchant(companyId, 'Alpha Trading', '0591111111');
    await merchant(companyId, 'Beta Foods', '+970592222222');
    await merchant(otherCompanyId, 'Alpha Foreign', '0591111111');
    await prisma.Worker.create({ companyId, fullName: 'أحمد سالم', phone: '+970599100201', status: 'OFFLINE' });
    await prisma.Worker.create({ companyId, fullName: 'Mona Driver', phone: '+970599100203', status: 'OFFLINE' });
    await prisma.Worker.create({ companyId: otherCompanyId, fullName: 'احمد Foreign', phone: '+970599100201', status: 'OFFLINE' });
    await parcel(companyId, adminId, '1234567897', '+970599300301', alpha.id);
    await parcel(companyId, adminId, 'FL-9000000001', '+970599300302');
    await parcel(otherCompanyId, otherAdminId, '1234567905', '+970599300301');
  }

  it('groups parcels, merchants and drivers for an administrator, own company only', async () => {
    await seed();
    const mona = await search.search(admin, 'mona');
    expect(mona.companyId).toBe(companyId);
    expect(mona.drivers?.map(row => row.name)).toEqual(['Mona Driver']);
    expect(mona.merchants).toEqual([]);
    expect(mona.parcels).toEqual([]);
    expect((await search.search(admin, 'alpha')).merchants?.map(row => row.name)).toEqual(['Alpha Trading']);
    expect(JSON.stringify(await search.search(admin, 'alpha'))).not.toMatch(/Foreign/);
    expect((await search.search(otherAdmin, 'احمد')).drivers?.map(row => row.name)).toEqual(['احمد Foreign']);
  });

  it('finds a parcel by full tracking number, its last four digits, or the recipient phone in any local or Arabic-digit form', async () => {
    await seed();
    const tracking = (term: string) => search.search(admin, term).then(result => result.parcels?.map(row => row.trackingNumber));
    expect(await tracking('1234567897')).toEqual(['1234567897']);
    expect(await tracking('٧٨٩٧')).toEqual(['1234567897']);
    expect(await tracking('fl-9000')).toEqual(['FL-9000000001']);
    expect(await tracking('0599 300 301')).toEqual(['1234567897']);
    expect(await tracking('٠٥٩٩٣٠٠٣٠١')).toEqual(['1234567897']);
    expect(await tracking('+970599300302')).toEqual(['FL-9000000001']);
    expect(await tracking('Fictional recipient')).toEqual([]);
    const row = (await search.search(admin, '1234567897')).parcels?.[0];
    expect(row).toEqual(expect.objectContaining({ trackingNumber: '1234567897', recipientPhone: '+970599300301', status: 'CREATED' }));
    expect(JSON.stringify(await search.search(admin, '0599300301'))).not.toContain('1234567905');
  });

  it('matches a merchant or driver by phone as well as name', async () => {
    await seed();
    expect((await search.search(admin, '0591111111')).merchants?.map(row => row.name)).toEqual(['Alpha Trading']);
    expect((await search.search(admin, '599100201')).drivers?.map(row => row.name)).toEqual(['أحمد سالم']);
    expect((await search.search(admin, 'احمد')).drivers?.map(row => row.name)).toEqual(['أحمد سالم']);
  });

  it('returns at most five rows per group, newest parcels first', async () => {
    for (let n = 1; n <= 7; n++) await merchant(companyId, `Bulk merchant ${n}`);
    for (let n = 1; n <= 7; n++) await prisma.Worker.create({ companyId, fullName: `Bulk driver ${n}`, phone: `+97059950000${n}`, status: 'OFFLINE' });
    for (let n = 1; n <= 7; n++) await parcel(companyId, adminId, `70000000${n}0`, '+970599777777', undefined, Temporal.Now.instant().add({ minutes: n }));
    const result = await search.search(admin, 'bulk');
    expect(result.merchants).toHaveLength(5);
    expect(result.drivers).toHaveLength(5);
    const phone = await search.search(admin, '599777777');
    expect(phone.parcels?.map(row => row.trackingNumber)).toEqual(['7000000070', '7000000060', '7000000050', '7000000040', '7000000030']);
  });

  it('treats % and _ literally and returns empty groups for a term under two characters', async () => {
    await seed();
    expect(await search.search(admin, '%')).toEqual({ companyId, parcels: [], merchants: [], drivers: [] });
    expect((await search.search(admin, 'al%')).merchants).toEqual([]);
    expect((await search.search(admin, 'a')).merchants).toEqual([]);
    expect((await search.search(admin, '')).parcels).toEqual([]);
  });

  it('answers each role only with the groups its pages allow, and refuses everyone else', async () => {
    await seed();
    const groups = async (actor: TokenPayload) => {
      const result = await search.search(actor, '599');
      return [result.parcels !== null, result.merchants !== null, result.drivers !== null];
    };
    expect(await groups(admin)).toEqual([true, true, true]);
    expect(await groups(operations)).toEqual([true, true, true]);
    expect(await groups(accountant)).toEqual([true, true, false]);
    expect(await groups(warehouse)).toEqual([true, false, false]);
    expect((await search.search(warehouse, 'alpha')).merchants).toBeNull();
    await expect(search.search(as(merchantUserId, 'MERCHANT'), 'alpha')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(search.search(as(merchantUserId, 'COMPANY_ADMIN', ''), 'alpha')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(search.search({ ...admin, sub: '' }, 'alpha')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  describe('pending request count', () => {
    async function requests() {
      const alpha = await merchant(companyId, 'Alpha Trading');
      const foreign = await merchant(otherCompanyId, 'Foreign Trading');
      const change = async (company: string, merchantId: string, requestedBy: string, status: 'REQUESTED' | 'REJECTED', tracking: string) => {
        const shipment = await parcel(company, requestedBy, tracking, '+970599300301', merchantId);
        await orm().MerchantParcelRequest.create({
          companyId: company, merchantId, shipmentId: shipment.id, kind: 'AMEND', status, parcelRevision: 1, proposed: {}, previous: {}, reason: 'Fictional reason', requestedBy,
          ...(status === 'REJECTED' ? { reviewedBy: requestedBy, reviewedAt: Temporal.Now.instant() } : {}),
        });
      };
      await change(companyId, alpha.id, adminId, 'REQUESTED', '1000000001');
      await change(companyId, alpha.id, adminId, 'REQUESTED', '1000000002');
      await change(companyId, alpha.id, adminId, 'REJECTED', '1000000003');
      await change(otherCompanyId, foreign.id, otherAdminId, 'REQUESTED', '1000000004');
      await orm().MerchantSettlementRequest.create({ companyId, merchantId: alpha.id, requestedBy: adminId, currency: 'ILS', status: 'REQUESTED' });
      await orm().MerchantSettlementRequest.create({ companyId, merchantId: alpha.id, requestedBy: adminId, currency: 'ILS', status: 'REVIEWED' });
      await orm().MerchantSettlementRequest.create({ companyId: otherCompanyId, merchantId: foreign.id, requestedBy: otherAdminId, currency: 'ILS', status: 'REQUESTED' });
    }

    it('counts only requests waiting for company review (status REQUESTED), per queue the role can open, own company only', async () => {
      await requests();
      expect(await counts.counts(admin)).toEqual({ companyId, parcelChanges: 2, settlements: 1, total: 3 });
      expect(await counts.counts(operations)).toEqual({ companyId, parcelChanges: 2, settlements: null, total: 2 });
      expect(await counts.counts(accountant)).toEqual({ companyId, parcelChanges: null, settlements: 1, total: 1 });
      expect(await counts.counts(otherAdmin)).toEqual({ companyId: otherCompanyId, parcelChanges: 1, settlements: 1, total: 2 });
    });

    it('is zero when nothing waits and refuses roles that cannot open Requests', async () => {
      expect(await counts.counts(admin)).toEqual({ companyId, parcelChanges: 0, settlements: 0, total: 0 });
      await expect(counts.counts(warehouse)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(counts.counts(as(merchantUserId, 'MERCHANT'))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(counts.counts({ ...admin, orgId: '' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(counts.counts({ ...admin, sub: '' })).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
