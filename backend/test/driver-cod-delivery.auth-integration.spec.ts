import { Temporal } from 'temporal-polyfill';
import { randomUUID } from 'node:crypto';
import { ConfigModule, ConfigService } from '@nestjs/config';
import {
  Global,
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class DriverCodMailModule {}
Global()(DriverCodMailModule);
Module({ providers: [{ provide: MailService, useValue: {} }], exports: [MailService] })(DriverCodMailModule);

type Currency = 'ILS' | 'JOD';
type Signed = { workerId: string; userId: string; token: string };

/**
 * OD-04 / OD-144..OD-149 driver delivery with COD (DRIVER_API_V1 §3.3):
 * POST /driver/parcels/:id/delivered with { amount, currency, idempotencyKey }
 * behind DRIVER_COD_DELIVERY_ENABLED (OD-147).
 */
describe('Driver COD delivery (OD-144..OD-149) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-cod-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-cod-refresh-secret-0123456789abcdef',
    DRIVER_COD_DELIVERY_ENABLED: 'true',
  });
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let phoneSerial = 0;
  const orm = () => prisma.db.orm.public;
  const key = () => `k_${randomUUID().replace(/-/g, '')}`;

  async function company(name: string, currency: Currency = 'ILS'): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name, currency });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id, fullName: `${name} administrator`, role: 'COMPANY_ADMIN',
      password: randomUUID(), isActive: true, isEmailVerified: true,
    });
    return { sub: user.id, orgId: row.id, email: '', role: 'COMPANY_ADMIN' };
  }

  async function driver(owner: TokenPayload, name: string): Promise<Signed> {
    const phone = `05993${String(++phoneSerial).padStart(5, '0')}`;
    const worker = await prisma.Worker.create({ companyId: owner.orgId, fullName: name, phone, status: 'OFFLINE' });
    const issued = await identity.issue(owner, worker.id);
    const token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!;
    await identity.accept({ token, password });
    const session = await login.signin(phone, password);
    const account = await orm().DriverAccount.where({ workerId: worker.id }).first();
    return { workerId: worker.id, userId: account!.userId, token: session.accessToken };
  }

  async function merchant(owner: TokenPayload, currency: Currency = 'ILS') {
    return orm().Merchant.create({
      companyId: owner.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567',
      pickupAddress: 'Pickup address', city: 'Nablus', currency, deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
  }

  /** An OUT_FOR_DELIVERY parcel of [owner]'s merchant, assigned to [workerId]. */
  async function parcel(
    owner: TokenPayload,
    workerId: string,
    fields: Record<string, unknown> = {},
    currency: Currency = 'ILS',
  ) {
    const seller = await merchant(owner, currency);
    // FINAL_INCLUSIVE needs its pricing snapshot (merchant pays, no service fee).
    const snapshot =
      fields.pricingMode === 'FINAL_INCLUSIVE'
        ? {
            deliveryZoneId: (await orm().DeliveryZone.create({ companyId: owner.orgId, name: `Fixture zone ${randomUUID()}`, city: 'Nablus', baseFeeMinor: 1500n })).id,
            pricingPlanId: (await orm().MerchantPlan.create({ companyId: owner.orgId, name: `Fixture plan ${randomUUID()}` })).id,
            pricingPlanVersion: '1', baseDeliveryFeeMinor: 1500n, discountMinor: 0n, promotionDiscountMinor: 0n,
            collectionMode: 'COD' as const,
          }
        : {};
    return prisma.Shipment.create({
      ...snapshot,
      companyId: owner.orgId, requestedBy: owner.sub, workerId, merchantId: seller.id,
      status: 'OUT_FOR_DELIVERY', custody: 'DRIVER',
      trackingNumber: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)),
      recipientName: 'Fictional recipient', recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia Street', currency, codMinor: 0n,
      deliveryFeeMinor: 1500n, serviceFeeMinor: 0n, feePayer: 'MERCHANT',
      ...fields,
    });
  }

  const deliver = (id: string, bearer: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/driver/parcels/${id}/delivered`)
      .auth(bearer, { type: 'bearer' })
      .send(body);

  async function snapshot(id: string, companyId: string) {
    const shipment = (await orm().Shipment.where({ id }).first())!;
    return {
      status: shipment.status,
      revision: shipment.revision,
      custody: shipment.custody,
      attempts: (await orm().ParcelAttempt.where({ shipmentId: id }).all()).length,
      history: (await orm().ShipmentHistory.where({ shipmentId: id }).all()).length,
      collections: await orm().CodCollection.where({ shipmentId: id }).all(),
      ledger: (await orm().MerchantLedgerEntry.where({ shipmentId: id }).all()).map((l) => ({
        kind: l.kind, amountMinor: l.amountMinor,
      })),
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
      await orm().MerchantPlan.where({ companyId }).deleteAll();
      await orm().DeliveryZone.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().DriverAccessEvent.where({ companyId }).deleteAll();
      await orm().DriverInvitation.where({ companyId }).deleteAll();
      await orm().DriverAccount.where({ companyId }).deleteAll();
      await orm().Worker.where({ companyId }).deleteAll();
      await orm().User.where({ companyId }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: companyId });
      await orm().Company.where({ id: companyId }).delete();
    }
    companies.length = 0;
  }

  let admin: TokenPayload, foreignAdmin: TokenPayload;
  let me: Signed, other: Signed, foreign: Signed;

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule, DriverCodMailModule, AuthModule, DriverIdentityModule, DriversModule,
      ],
    })
      .overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma)
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    identity = app.get(DriverIdentityService);
    login = app.get(DriverAuthService);
  });
  beforeEach(async () => {
    config.set('DRIVER_COD_DELIVERY_ENABLED', 'true');
    await cleanup();
    admin = await company('Driver COD fixture');
    foreignAdmin = await company('Foreign driver COD fixture');
    me = await driver(admin, 'Driver one');
    other = await driver(admin, 'Driver two');
    foreign = await driver(foreignAdmin, 'Foreign driver');
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('collects exactly collectionTotal(): status, custody, attempt, collection by the driver, GOODS, COD_COLLECTED and the request in one write', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const idempotencyKey = key();
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey, note: 'Paid in cash' });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ parcelId: row.id, status: 'DELIVERED', amountToCollect: '100.00' });
    const after = await snapshot(row.id, admin.orgId);
    expect(after).toMatchObject({ status: 'DELIVERED', custody: 'CUSTOMER', attempts: 1 });
    expect(after.collections).toHaveLength(1);
    expect(after.collections[0]).toMatchObject({
      workerId: me.workerId, recordedBy: me.userId, method: 'CASH', currency: 'ILS', amountMinor: 10000n, goodsMinor: 10000n,
    });
    expect(after.ledger).toContainEqual({ kind: 'GOODS', amountMinor: 10000n });
    const events = (await orm().ShipmentHistory.where({ shipmentId: row.id }).all()).map((h) => [h.event, h.actorId]);
    expect(events).toContainEqual(['COD_COLLECTED', me.userId]);
    const stored = await orm().MonetaryRequest.where({ companyId: admin.orgId, key: idempotencyKey }).first();
    expect(stored?.resultId).toBe(after.collections[0].id);
  });

  it.each([
    ['JOD "5.250"', 'JOD', 5250n, '5.250', 200],
    ['JOD "5.25"', 'JOD', 5250n, '5.25', 200],
    ['JOD "5.2501" (more decimals than JOD has)', 'JOD', 5250n, '5.2501', 400],
    ['ILS "12.5"', 'ILS', 1250n, '12.5', 200],
    ['a goods amount above 2^53 minor units', 'JOD', 9007199254740993n, '9007199254740.993', 200],
  ] as const)('money: %s', async (_label, currency, codMinor, amount, status) => {
    const owner = currency === 'JOD' ? await company('JOD company', 'JOD') : admin;
    const driverOf = currency === 'JOD' ? await driver(owner, 'JOD driver') : me;
    const row = await parcel(owner, driverOf.workerId, { codMinor }, currency);
    const before = await snapshot(row.id, owner.orgId);
    const response = await deliver(row.id, driverOf.token, { revision: row.revision, amount, currency, idempotencyKey: key() });
    expect(response.status).toBe(status);
    const after = await snapshot(row.id, owner.orgId);
    if (status === 200) {
      expect(after.collections[0].amountMinor).toBe(codMinor);
      expect(after.ledger).toContainEqual({ kind: 'GOODS', amountMinor: codMinor });
    } else expect(after).toEqual(before);
  });

  it('customer pays fees (LEGACY): total = goods + delivery + service; FINAL_INCLUSIVE (merchant pays): total = goods only', async () => {
    const customerPays = await parcel(admin, me.workerId, { codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'CUSTOMER' });
    expect((await deliver(customerPays.id, me.token, { revision: customerPays.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() })).body)
      .toMatchObject({ code: 'AMOUNT_MISMATCH', details: { amountToCollect: '117.00', currency: 'ILS' } });
    const paid = await deliver(customerPays.id, me.token, { revision: customerPays.revision, amount: '117.00', currency: 'ILS', idempotencyKey: key() });
    expect(paid.status).toBe(200);
    expect((await snapshot(customerPays.id, admin.orgId)).collections[0]).toMatchObject({ amountMinor: 11700n, goodsMinor: 10000n });

    const inclusive = await parcel(admin, me.workerId, { codMinor: 10000n, deliveryFeeMinor: 1500n, feePayer: 'MERCHANT', pricingMode: 'FINAL_INCLUSIVE' });
    const response = await deliver(inclusive.id, me.token, { revision: inclusive.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(response.status).toBe(200);
    expect((await snapshot(inclusive.id, admin.orgId)).collections[0]).toMatchObject({ amountMinor: 10000n });
  });

  it('partial or over amount: 409 AMOUNT_MISMATCH with the amount to collect, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    for (const amount of ['99.99', '100.01', '0', '50']) {
      const response = await deliver(row.id, me.token, { revision: row.revision, amount, currency: 'ILS', idempotencyKey: key() });
      expect(response.status, amount).toBe(409);
      expect(response.body).toMatchObject({ code: 'AMOUNT_MISMATCH', details: { amountToCollect: '100.00', currency: 'ILS' } });
    }
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('currency: not the parcel or company currency is 400, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'JOD', idempotencyKey: key() });
    expect(response.status).toBe(400);
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('old clients and incomplete bodies: 409 COD_REQUIRED, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    for (const body of [
      { revision: row.revision },
      { revision: row.revision, amount: '100.00', currency: 'ILS' },
      { revision: row.revision, amount: '100.00', idempotencyKey: key() },
      { revision: row.revision, currency: 'ILS', idempotencyKey: key() },
    ]) {
      const response = await deliver(row.id, me.token, body);
      expect(response.status, JSON.stringify(body)).toBe(409);
      expect(response.body.code).toBe('COD_REQUIRED');
    }
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('nothing to collect: an amount is 400; without one the v1 delivery works', async () => {
    const row = await parcel(admin, me.workerId);
    expect((await deliver(row.id, me.token, { revision: row.revision, amount: '0', currency: 'ILS', idempotencyKey: key() })).status).toBe(400);
    expect((await deliver(row.id, me.token, { revision: row.revision })).status).toBe(200);
    expect((await snapshot(row.id, admin.orgId)).collections).toHaveLength(0);
  });

  it('double submit: same key and payload replays 200 with identical bodies; one collection, one GOODS, one DELIVERY_FEE', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const body = { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() };
    const first = await deliver(row.id, me.token, body);
    const second = await deliver(row.id, me.token, body);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // Same payload; only the envelope's response timestamp differs.
    expect(second.body.data).toEqual(first.body.data);
    const after = await snapshot(row.id, admin.orgId);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'GOODS')).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'DELIVERY_FEE').length).toBeLessThanOrEqual(1);
    expect(after.attempts).toBe(1);
    expect(after.requests).toBe(1);
  });

  it('same key with a different payload: 409 IDEMPOTENCY_KEY_REUSED; a new key after success: 409 REVISION_CONFLICT', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const idempotencyKey = key();
    expect((await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey })).status).toBe(200);
    const reused = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey, note: 'changed' });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const fresh = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(fresh.status).toBe(409);
    expect(fresh.body.code).toBe('REVISION_CONFLICT');
    const current = (await orm().Shipment.where({ id: row.id }).first())!;
    const late = await deliver(row.id, me.token, { revision: current.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('INVALID_TRANSITION');
    expect((await snapshot(row.id, admin.orgId)).collections).toHaveLength(1);
  });

  it('parallel: the same key twice gives two identical 200s and one collection; different keys give one 200 and one conflict', async () => {
    const same = await parcel(admin, me.workerId, { codMinor: 10000n });
    const body = { revision: same.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() };
    const [a, b] = await Promise.all([deliver(same.id, me.token, body), deliver(same.id, me.token, body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.data).toEqual(b.body.data);
    expect((await snapshot(same.id, admin.orgId)).collections).toHaveLength(1);

    const race = await parcel(admin, me.workerId, { codMinor: 10000n });
    const results = await Promise.all([1, 2].map(() =>
      deliver(race.id, me.token, { revision: race.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe('REVISION_CONFLICT');
    const after = await snapshot(race.id, admin.orgId);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger.filter((l) => l.kind === 'GOODS')).toHaveLength(1);
  });

  it('another driver of the company and a driver of another company: 404 PARCEL_NOT_FOUND, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    for (const intruder of [other, foreign]) {
      const response = await deliver(row.id, intruder.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('PARCEL_NOT_FOUND');
    }
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('OD-118: suspended 403 DRIVER_SUSPENDED and offboarded 403 DRIVER_OFFBOARDED, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    await orm().Worker.where({ id: me.workerId }).update({ status: 'SUSPENDED' });
    const suspended = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(suspended.status).toBe(403);
    expect(suspended.body.code).toBe('DRIVER_SUSPENDED');
    await orm().Worker.where({ id: me.workerId }).update({ status: 'OFFLINE', offboardedAt: Temporal.Now.instant() });
    const offboarded = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(offboarded.status).toBe(403);
    expect(offboarded.body.code).toBe('DRIVER_OFFBOARDED');
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('rollback: an inactive merchant (OD-13) leaves status, attempt, collection, ledger and key unchanged', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    await orm().Merchant.where({ id: row.merchantId! }).update({ activationStatus: 'PENDING', legacyActivation: false });
    const before = await snapshot(row.id, admin.orgId);
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(response.status).toBe(409);
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('rollback: a ledger failure inside the write undoes the delivery, the attempt, the collection and the key', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    // Injected failure: the GOODS posting key is already taken, so the ledger
    // insert after the delivery and the collection fails in the same transaction.
    await orm().MerchantLedgerEntry.create({
      companyId: admin.orgId, merchantId: row.merchantId!, currency: 'ILS', kind: 'ADJUSTMENT', amountMinor: 1n,
      reason: 'Injected posting-key collision', actorId: admin.sub, postingKey: `GOODS:${row.id}`,
    });
    const before = await snapshot(row.id, admin.orgId);
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(response.status).toBe(409);
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('a recorded collection on the parcel: 409 COLLECTION_EXISTS, nothing written', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    await orm().CodCollection.create({
      companyId: admin.orgId, shipmentId: row.id, merchantId: row.merchantId!, workerId: me.workerId, currency: 'ILS',
      amountMinor: 10000n, goodsMinor: 10000n, method: 'CASH', recordedBy: admin.sub,
    });
    const before = await snapshot(row.id, admin.orgId);
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('COLLECTION_EXISTS');
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
  });

  it('OD-147 flag off: exactly the v1 behavior, 409 COD_REQUIRED even with amount, currency and key', async () => {
    config.set('DRIVER_COD_DELIVERY_ENABLED', 'false');
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const before = await snapshot(row.id, admin.orgId);
    const response = await deliver(row.id, me.token, { revision: row.revision, amount: '100.00', currency: 'ILS', idempotencyKey: key() });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('COD_REQUIRED');
    expect(await snapshot(row.id, admin.orgId)).toEqual(before);
    // Nothing to collect: the v1 delivery ignores the new fields with the flag off.
    const free = await parcel(admin, me.workerId);
    expect((await deliver(free.id, me.token, { revision: free.revision, amount: '1.00' })).status).toBe(200);
  });

  it('OD-145: a customer who cannot pay is recorded with failed + COD_NOT_AVAILABLE', async () => {
    const row = await parcel(admin, me.workerId, { codMinor: 10000n });
    const response = await request(app.getHttpServer())
      .post(`/driver/parcels/${row.id}/failed`)
      .auth(me.token, { type: 'bearer' })
      .send({ revision: row.revision, reason: 'COD_NOT_AVAILABLE' });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('FAILED_DELIVERY');
    const attempt = await orm().ParcelAttempt.where({ shipmentId: row.id }).first();
    expect(attempt?.reason).toBe('COD_NOT_AVAILABLE');
    expect((await snapshot(row.id, admin.orgId)).collections).toHaveLength(0);
  });
});
