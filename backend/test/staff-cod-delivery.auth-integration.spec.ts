import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { ParcelLedger } from '../src/modules/parcels/parcel-ledger.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

type Role = 'COMPANY_ADMIN' | 'OPERATIONS' | 'ACCOUNTANT' | 'WAREHOUSE';
type Currency = 'ILS' | 'JOD';
type Outcome = { status: number; code?: string; details?: unknown; data?: unknown };

/**
 * OD-144 / OD-148 staff gap (OD-155..OD-159): with STAFF_COD_DELIVERY_ENFORCED,
 * a staff DELIVERED on a parcel with an amount to collect needs COMPANY_ADMIN
 * and the collection, in one write with the driver endpoint's checks and
 * idempotency. Flag off: today's behavior.
 */
describe('Staff COD delivery (OD-144, OD-148, OD-155..OD-159) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const config = new ConfigService({ STAFF_COD_DELIVERY_ENFORCED: 'true' });
  let prisma: PrismaService, store: ParcelStore, ops: ParcelOperationsRepository, legacy: ParcelOperationsRepository;
  let roles: Record<Role, TokenPayload>;
  let foreign: TokenPayload;
  let workerId: string;
  const orm = () => prisma.db.orm.public;
  const key = () => `k_${randomUUID().replace(/-/g, '')}`;

  async function company(name: string, currency: Currency = 'ILS') {
    const row = await prisma.Company.create({ name, currency });
    companies.push(row.id);
    const users = {} as Record<Role, TokenPayload>;
    for (const role of ['COMPANY_ADMIN', 'OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'] as const) {
      const user = await prisma.User.create({
        companyId: row.id, fullName: `${name} ${role}`, role, password: randomUUID(),
        isActive: true, isEmailVerified: true,
      });
      users[role] = { sub: user.id, orgId: row.id, email: '', role };
    }
    return users;
  }

  async function worker(companyId: string) {
    return (await prisma.Worker.create({ companyId, fullName: 'Driver', phone: `+97059${Math.floor(1e6 + Math.random() * 8e6)}`, status: 'OFFLINE' })).id;
  }

  async function parcel(owner: TokenPayload, fields: Record<string, unknown> = {}, currency: Currency = 'ILS', driver = workerId) {
    const seller = await orm().Merchant.create({
      companyId: owner.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567',
      pickupAddress: 'Pickup address', city: 'Nablus', currency, deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
    return prisma.Shipment.create({
      companyId: owner.orgId, requestedBy: owner.sub, workerId: driver, merchantId: seller.id,
      status: 'OUT_FOR_DELIVERY', custody: 'DRIVER',
      trackingNumber: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)),
      recipientName: 'Fictional recipient', recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia Street', currency, codMinor: 0n,
      deliveryFeeMinor: 1500n, serviceFeeMinor: 0n, feePayer: 'MERCHANT',
      ...fields,
    });
  }

  async function outcome(run: () => Promise<unknown>): Promise<Outcome> {
    try {
      return { status: 200, data: await run() };
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      const body = error.getResponse();
      const fields = typeof body === 'object' && body ? (body as { code?: string; details?: unknown }) : {};
      return { status: error.getStatus(), code: fields.code, details: fields.details };
    }
  }

  const collection = (amount: string, currency = 'ILS', method = 'CASH') => ({
    amount, currency, method, idempotencyKey: key(),
  });
  /** Both staff paths that can set DELIVERED. */
  const viaTransition = (actor: TokenPayload, id: string, revision: number, extra: Record<string, unknown> = {}, repo = ops) =>
    outcome(() => repo.transition(actor, id, { revision, status: 'DELIVERED', ...extra } as never));
  const viaAttempt = (actor: TokenPayload, id: string, revision: number, extra: Record<string, unknown> = {}, repo = ops) =>
    outcome(() => repo.attempt(actor, id, { revision, outcome: 'DELIVERED', ...extra } as never));

  async function snapshot(id: string, companyId: string) {
    const shipment = (await orm().Shipment.where({ id }).first())!;
    return {
      status: shipment.status,
      revision: shipment.revision,
      custody: shipment.custody,
      attempts: (await orm().ParcelAttempt.where({ shipmentId: id }).all()).length,
      history: (await orm().ShipmentHistory.where({ shipmentId: id }).all()).length,
      collections: await orm().CodCollection.where({ shipmentId: id }).all(),
      ledger: (await orm().MerchantLedgerEntry.where({ shipmentId: id }).all()).map((l) => ({ kind: l.kind, amountMinor: l.amountMinor })),
      requests: (await orm().MonetaryRequest.where({ companyId }).all()).length,
    };
  }

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().MonetaryRequest.where({ companyId }).deleteAll();
      await orm().MerchantLedgerEntry.where({ companyId }).deleteAll();
      await orm().CodCollection.where({ companyId }).deleteAll();
      await orm().ParcelReturn.where({ companyId }).deleteAll();
      await orm().ParcelAttempt.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length)
        await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().Worker.where({ companyId }).deleteAll();
      await orm().User.where({ companyId }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: companyId });
      await orm().Company.where({ id: companyId }).delete();
    }
    companies.length = 0;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    store = new ParcelStore(prisma);
    const ledger = new ParcelLedger(store);
    const pricing = new MerchantPricingService(new MerchantPricingRepository(store));
    ops = new ParcelOperationsRepository(store, ledger, pricing, config);
    // Built as before this change (no configuration): the flag is off.
    legacy = new ParcelOperationsRepository(store, ledger, pricing);
  });
  beforeEach(async () => {
    config.set('STAFF_COD_DELIVERY_ENFORCED', 'true');
    await cleanup();
    roles = await company('Staff COD fixture');
    foreign = (await company('Foreign staff COD fixture')).COMPANY_ADMIN;
    workerId = await worker(roles.COMPANY_ADMIN.orgId);
  });
  afterAll(async () => {
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it.each([['transition', viaTransition], ['attempts', viaAttempt]] as const)(
    'COMPANY_ADMIN via %s: delivery and collection in one write (driver = parcel worker, recorded by the admin, method kept)',
    async (_path, deliver) => {
      const admin = roles.COMPANY_ADMIN;
      const row = await parcel(admin, { codMinor: 10000n });
      const body = collection('100.00', 'ILS', 'BANK_TRANSFER');
      const result = await deliver(admin, row.id, row.revision, body);
      expect(result.status).toBe(200);
      const after = await snapshot(row.id, admin.orgId);
      expect(after).toMatchObject({ status: 'DELIVERED', custody: 'CUSTOMER', attempts: 1, requests: 1 });
      expect(after.collections).toHaveLength(1);
      expect(after.collections[0]).toMatchObject({ workerId, recordedBy: admin.sub, method: 'BANK_TRANSFER', amountMinor: 10000n });
      expect(after.ledger).toContainEqual({ kind: 'GOODS', amountMinor: 10000n });
      const events = (await orm().ShipmentHistory.where({ shipmentId: row.id }).all()).map((h) => [h.event, h.actorId]);
      expect(events).toContainEqual(['COD_COLLECTED', admin.sub]);
      const stored = await orm().MonetaryRequest.where({ companyId: admin.orgId, key: body.idempotencyKey }).first();
      expect(stored?.resultId).toBe(after.collections[0].id);
    },
  );

  it('role matrix: OPERATIONS 409 COD_REQUIRED even with the collection; ACCOUNTANT and WAREHOUSE keep 403 (no status changes at all); nothing written', async () => {
    const row = await parcel(roles.COMPANY_ADMIN, { codMinor: 10000n });
    const before = await snapshot(row.id, row.companyId);
    for (const deliver of [viaTransition, viaAttempt]) {
      const operations = await deliver(roles.OPERATIONS, row.id, row.revision, collection('100.00'));
      expect(operations).toMatchObject({ status: 409, code: 'COD_REQUIRED' });
      for (const role of ['ACCOUNTANT', 'WAREHOUSE'] as const)
        expect((await deliver(roles[role], row.id, row.revision, collection('100.00'))).status, role).toBe(403);
    }
    expect(await snapshot(row.id, row.companyId)).toEqual(before);
  });

  it('COMPANY_ADMIN without the collection, or with any field missing: 409 COD_REQUIRED, nothing written', async () => {
    const admin = roles.COMPANY_ADMIN;
    const row = await parcel(admin, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    const full = collection('100.00');
    for (const missing of [undefined, 'amount', 'currency', 'method', 'idempotencyKey'] as const) {
      const extra: Record<string, unknown> = missing === undefined ? {} : { ...full };
      if (missing) delete extra[missing];
      expect(await viaTransition(admin, row.id, row.revision, extra), String(missing)).toMatchObject({ status: 409, code: 'COD_REQUIRED' });
    }
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it.each([
    ['JOD "5.250"', 'JOD', 5250n, '5.250', 200],
    ['JOD "5.25"', 'JOD', 5250n, '5.25', 200],
    ['JOD "5.2501" (more decimals than JOD has)', 'JOD', 5250n, '5.2501', 400],
    ['ILS "12.5"', 'ILS', 1250n, '12.5', 200],
    ['a goods amount above 2^53 minor units', 'JOD', 9007199254740993n, '9007199254740.993', 200],
  ] as const)('money: %s', async (_label, currency, codMinor, amount, status) => {
    const owners = currency === 'JOD' ? await company('JOD company', 'JOD') : roles;
    const admin = owners.COMPANY_ADMIN;
    const driver = currency === 'JOD' ? await worker(admin.orgId) : workerId;
    const row = await parcel(admin, { codMinor }, currency, driver);
    const before = await snapshot(row.id, admin.orgId);
    const result = await viaTransition(admin, row.id, row.revision, collection(amount, currency));
    expect(result.status).toBe(status);
    const after = await snapshot(row.id, admin.orgId);
    if (status === 200) expect(after.collections[0].amountMinor).toBe(codMinor);
    else expect(after).toEqual(before);
  });

  it('partial or over: 409 AMOUNT_MISMATCH with the amount to collect; wrong currency 400; nothing written', async () => {
    const admin = roles.COMPANY_ADMIN;
    const row = await parcel(admin, { codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'CUSTOMER' });
    const before = await snapshot(row.id, admin.orgId);
    for (const amount of ['100.00', '117.01', '0']) {
      const result = await viaAttempt(admin, row.id, row.revision, collection(amount));
      expect(result, amount).toMatchObject({ status: 409, code: 'AMOUNT_MISMATCH', details: { amountToCollect: '117.00', currency: 'ILS' } });
    }
    expect((await viaAttempt(admin, row.id, row.revision, collection('117.00', 'JOD'))).status).toBe(400);
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('double submit: same key replays 200; one collection, one GOODS, one DELIVERY_FEE; a different body with that key is 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const admin = roles.COMPANY_ADMIN;
    const row = await parcel(admin, { codMinor: 10000n });
    const body = collection('100.00');
    const first = await viaTransition(admin, row.id, row.revision, body);
    const second = await viaTransition(admin, row.id, row.revision, body);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.data).toEqual(first.data);
    const after = await snapshot(row.id, admin.orgId);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'GOODS')).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'DELIVERY_FEE').length).toBeLessThanOrEqual(1);
    expect(after.attempts).toBe(1);
    expect(await viaTransition(admin, row.id, row.revision, { ...body, note: 'changed' })).toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect((await viaTransition(admin, row.id, row.revision, collection('100.00'))).status).toBe(409);
  });

  it('parallel: the same key twice gives two 200s and one collection; different keys give one 200 and one 409', async () => {
    const admin = roles.COMPANY_ADMIN;
    const same = await parcel(admin, { codMinor: 10000n });
    const body = collection('100.00');
    const pair = await Promise.all([viaTransition(admin, same.id, same.revision, body), viaAttempt(admin, same.id, same.revision, body)]);
    expect(pair.map((r) => r.status)).toEqual([200, 200]);
    expect((await snapshot(same.id, admin.orgId)).collections).toHaveLength(1);

    const race = await parcel(admin, { codMinor: 10000n });
    const results = await Promise.all([1, 2].map(() => viaTransition(admin, race.id, race.revision, collection('100.00'))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await snapshot(race.id, admin.orgId);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'GOODS')).toHaveLength(1);
  });

  it('cross-tenant: another company admin gets 404, nothing written', async () => {
    const row = await parcel(roles.COMPANY_ADMIN, { codMinor: 10000n });
    const before = await snapshot(row.id, row.companyId);
    expect((await viaTransition(foreign, row.id, row.revision, collection('100.00'))).status).toBe(404);
    expect(await snapshot(row.id, row.companyId)).toEqual(before);
  });

  it('rollback: an inactive merchant (OD-13) and an injected ledger failure leave status, attempt, collection, ledger and key unchanged', async () => {
    const admin = roles.COMPANY_ADMIN;
    const inactive = await parcel(admin, { codMinor: 10000n });
    await orm().Merchant.where({ id: inactive.merchantId! }).update({ activationStatus: 'PENDING', legacyActivation: false });
    let before = await snapshot(inactive.id, admin.orgId);
    expect((await viaTransition(admin, inactive.id, inactive.revision, collection('100.00'))).status).toBe(409);
    expect(await snapshot(inactive.id, admin.orgId)).toEqual(before);

    const collision = await parcel(admin, { codMinor: 10000n });
    await orm().MerchantLedgerEntry.create({
      companyId: admin.orgId, merchantId: collision.merchantId!, currency: 'ILS', kind: 'ADJUSTMENT', amountMinor: 1n,
      reason: 'Injected posting-key collision', actorId: admin.sub, postingKey: `GOODS:${collision.id}`,
    });
    before = await snapshot(collision.id, admin.orgId);
    expect((await viaTransition(admin, collision.id, collision.revision, collection('100.00'))).status).toBe(409);
    expect(await snapshot(collision.id, admin.orgId)).toEqual(before);
  });

  it('a recorded collection: 409 COLLECTION_EXISTS; nothing to collect and already DELIVERED parcels are unchanged', async () => {
    const admin = roles.COMPANY_ADMIN;
    const recorded = await parcel(admin, { codMinor: 10000n });
    await orm().CodCollection.create({
      companyId: admin.orgId, shipmentId: recorded.id, merchantId: recorded.merchantId!, workerId, currency: 'ILS',
      amountMinor: 10000n, goodsMinor: 10000n, method: 'CASH', recordedBy: admin.sub,
    });
    expect(await viaTransition(admin, recorded.id, recorded.revision, collection('100.00'))).toMatchObject({ status: 409, code: 'COLLECTION_EXISTS' });
    // Nothing to collect: every role allowed today still delivers without a collection.
    const free = await parcel(admin);
    expect((await viaAttempt(roles.OPERATIONS, free.id, free.revision)).status).toBe(200);
    expect((await snapshot(free.id, admin.orgId)).collections).toHaveLength(0);
  });

  it('read model: deliveryRequiresCollection, and DELIVERED is not offered to non-admins for a parcel with an amount to collect', async () => {
    const row = await parcel(roles.COMPANY_ADMIN, { codMinor: 10000n });
    const free = await parcel(roles.COMPANY_ADMIN);
    const admin = await ops.details(roles.COMPANY_ADMIN, row.id);
    const operations = await ops.details(roles.OPERATIONS, row.id);
    expect(admin.deliveryRequiresCollection).toBe(true);
    expect(admin.allowedTransitions).toContain('DELIVERED');
    expect(admin.actions.transitions).toContain('DELIVERED');
    expect(operations.deliveryRequiresCollection).toBe(true);
    expect(operations.allowedTransitions).not.toContain('DELIVERED');
    expect(operations.actions.transitions).not.toContain('DELIVERED');
    const freeOperations = await ops.details(roles.OPERATIONS, free.id);
    expect(freeOperations.deliveryRequiresCollection).toBe(false);
    expect(freeOperations.allowedTransitions).toContain('DELIVERED');
  });

  it('OD-156 flag off: exactly today (OPERATIONS delivers a COD parcel without a collection; DELIVERED offered; no requirement)', async () => {
    config.set('STAFF_COD_DELIVERY_ENFORCED', 'false');
    for (const repo of [ops, legacy]) {
      const row = await parcel(roles.COMPANY_ADMIN, { codMinor: 10000n });
      const details = await repo.details(roles.OPERATIONS, row.id);
      expect(details.deliveryRequiresCollection).toBe(false);
      expect(details.allowedTransitions).toContain('DELIVERED');
      expect((await viaAttempt(roles.OPERATIONS, row.id, row.revision, collection('100.00'), repo)).status).toBe(200);
      const after = await snapshot(row.id, row.companyId);
      expect(after.status).toBe('DELIVERED');
      expect(after.collections).toHaveLength(0);
    }
  });
});
