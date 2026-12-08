import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Global,
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import { TRANSITIONS } from '../src/modules/parcels/parcel-domain.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { ParcelRow } from '../src/modules/parcels/parcel-store.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class DriverActionsMailModule {}
Global()(DriverActionsMailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(DriverActionsMailModule);

type Action = 'start-delivery' | 'delivered' | 'failed';
type Status = ParcelRow['status'];

/** DRIVER_API_V1 §4: the only driver transitions in v1. */
const ALLOWED: Record<Action, readonly string[]> = {
  'start-delivery': ['ASSIGNED', 'FAILED_DELIVERY'],
  delivered: ['OUT_FOR_DELIVERY'],
  failed: ['OUT_FOR_DELIVERY'],
};
const RESULT: Record<Action, string> = {
  'start-delivery': 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  failed: 'FAILED_DELIVERY',
};
const ACTIONS = Object.keys(ALLOWED) as Action[];
/** Every persisted status, legacy included; checked against TRANSITIONS below. */
const STATUSES: readonly Status[] = [
  'CREATED', 'READY_FOR_DISPATCH', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY',
  'DELIVERED', 'CANCELLED', 'FAILED_DELIVERY', 'RESCHEDULED', 'RETURNED', 'ON_HOLD',
  'RECEIVED_FROM_MERCHANT', 'AT_WAREHOUSE', 'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE', 'RETURNED_TO_MERCHANT',
];

/**
 * Queries one driver action costs, whatever the parcel's history length
 * (auth, company gate, identity re-check, write, and the ParcelDetail read).
 */
const QUERIES_PER_ACTION = 19;

describe('Driver API v1 PR-3 actions (OD-115..OD-122, OD-132, OD-136) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-actions-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-actions-refresh-secret-0123456789abcdef',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let drivers: DriversService;
  let operations: ParcelOperationsRepository;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  type Signed = { workerId: string; userId: string; token: string };
  let me: Signed, other: Signed, foreign: Signed;
  let phoneSerial = 0;

  const orm = () => prisma.db.orm.public;

  async function company(name: string): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id,
      fullName: `${name} administrator`,
      role: 'COMPANY_ADMIN',
      password: randomUUID(),
      isActive: true,
      isEmailVerified: true,
    });
    return { sub: user.id, orgId: row.id, email: '', role: 'COMPANY_ADMIN' };
  }

  async function driver(owner: TokenPayload, name: string): Promise<Signed> {
    const phone = `05992${String(++phoneSerial).padStart(5, '0')}`;
    const worker = await prisma.Worker.create({
      companyId: owner.orgId,
      fullName: name,
      phone,
      status: 'OFFLINE',
    });
    const issued = await identity.issue(owner, worker.id);
    const token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!;
    await identity.accept({ token, password });
    const session = await login.signin(phone, password);
    const account = await orm().DriverAccount.where({ workerId: worker.id }).first();
    return { workerId: worker.id, userId: account!.userId, token: session.accessToken };
  }

  async function merchant(owner: TokenPayload) {
    return orm().Merchant.create({
      companyId: owner.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567',
      pickupAddress: 'Pickup address', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
  }

  async function shipment(
    owner: TokenPayload,
    workerId: string | null,
    status: Status,
    fields: Record<string, unknown> = {},
  ) {
    return prisma.Shipment.create({
      companyId: owner.orgId,
      requestedBy: owner.sub,
      workerId,
      status,
      custody: status === 'OUT_FOR_DELIVERY' ? 'DRIVER' : 'COMPANY',
      trackingNumber: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)),
      recipientName: 'Fictional recipient',
      recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia Street',
      currency: 'ILS',
      codMinor: 0n,
      ...fields,
    });
  }

  const post = (id: string, action: Action, bearer: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(`/driver/parcels/${id}/${action}`)
      .auth(bearer, { type: 'bearer' })
      .send(body);
  const bodyFor = (action: Action, revision: number): Record<string, unknown> =>
    action === 'failed'
      ? { revision, reason: 'CUSTOMER_UNREACHABLE' }
      : { revision };

  async function snapshot(id: string) {
    const parcel = await orm().Shipment.where({ id }).first();
    const attempts = await orm().ParcelAttempt.where({ shipmentId: id }).all();
    const history = await orm().ShipmentHistory.where({ shipmentId: id }).all();
    const ledger = await orm().MerchantLedgerEntry.where({ shipmentId: id }).all();
    const returns = await orm().ParcelReturn.where({ shipmentId: id }).all();
    return { parcel: parcel!, attempts, history, ledger, returns };
  }
  async function expectUnchanged(id: string, before: Awaited<ReturnType<typeof snapshot>>) {
    const after = await snapshot(id);
    expect(after.parcel.status).toBe(before.parcel.status);
    expect(after.parcel.revision).toBe(before.parcel.revision);
    expect(after.parcel.custody).toBe(before.parcel.custody);
    expect(after.parcel.attemptCount).toBe(before.parcel.attemptCount);
    expect(after.attempts).toHaveLength(before.attempts.length);
    expect(after.history).toHaveLength(before.history.length);
    expect(after.ledger).toHaveLength(before.ledger.length);
  }

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().MerchantLedgerEntry.where({ companyId }).deleteAll();
      await orm().ParcelReturn.where({ companyId }).deleteAll();
      await orm().ParcelAttempt.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length)
        await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
      await orm().MerchantPlan.where({ companyId }).deleteAll();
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

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        DriverActionsMailModule,
        AuthModule,
        DriverIdentityModule,
        DriversModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    identity = app.get(DriverIdentityService);
    login = app.get(DriverAuthService);
    drivers = app.get(DriversService);
    operations = app.get(ParcelOperationsRepository);
  });
  beforeEach(async () => {
    await cleanup();
    admin = await company('Driver actions fixture');
    foreignAdmin = await company('Foreign driver actions fixture');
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

  it('§4 state machine: every action from every status is either the approved transition or 409 INVALID_TRANSITION', async () => {
    expect([...STATUSES].sort()).toEqual(Object.keys(TRANSITIONS).sort());
    for (const action of ACTIONS)
      for (const status of STATUSES) {
        const parcel = await shipment(admin, me.workerId, status);
        const before = await snapshot(parcel.id);
        const response = await post(parcel.id, action, me.token, bodyFor(action, parcel.revision));
        const label = `${action} from ${status}`;
        if (ALLOWED[action].includes(status)) {
          expect(response.status, label).toBe(200);
          expect(response.body.data, label).toMatchObject({
            parcelId: parcel.id, status: RESULT[action], revision: parcel.revision + 1,
          });
        } else {
          expect(response.status, label).toBe(409);
          expect(response.body.code, label).toBe('INVALID_TRANSITION');
          await expectUnchanged(parcel.id, before);
        }
      }
  });

  it('start-delivery: ASSIGNED and FAILED_DELIVERY -> OUT_FOR_DELIVERY with DRIVER custody (OD-116), the driver as history actor', async () => {
    for (const status of ['ASSIGNED', 'FAILED_DELIVERY'] as const) {
      const parcel = await shipment(admin, me.workerId, status);
      const data = (await post(parcel.id, 'start-delivery', me.token, { revision: parcel.revision }).expect(200)).body.data;
      expect(data).toMatchObject({ parcelId: parcel.id, status: 'OUT_FOR_DELIVERY', revision: parcel.revision + 1 });
      expect(Array.isArray(data.attempts)).toBe(true);
      const after = await snapshot(parcel.id);
      expect(after.parcel).toMatchObject({ custody: 'DRIVER', responsibleActorId: me.userId, attemptCount: 0 });
      expect(after.history).toHaveLength(1);
      expect(after.history[0]).toMatchObject({
        event: 'STATUS_CHANGED', actorId: me.userId, fromStatus: status, toStatus: 'OUT_FOR_DELIVERY', custody: 'DRIVER',
      });
      expect(after.attempts).toHaveLength(0);
      expect(after.ledger).toHaveLength(0);
    }
  });

  it('delivered: only with nothing to collect; records the attempt, CUSTOMER custody and the existing DELIVERY_FEE charge', async () => {
    const shop = await merchant(admin);
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', {
      merchantId: shop.id, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'MERCHANT',
    });
    const data = (await post(parcel.id, 'delivered', me.token, { revision: parcel.revision, note: '  Left with neighbour  ' }).expect(200)).body.data;
    expect(data).toMatchObject({ status: 'DELIVERED', attemptCount: 1, amountToCollect: '0.00' });
    expect(data.attempts).toEqual([expect.objectContaining({ outcome: 'DELIVERED', reason: null, note: 'Left with neighbour' })]);
    const after = await snapshot(parcel.id);
    expect(after.parcel).toMatchObject({ custody: 'CUSTOMER', locationSource: 'VERIFIED_DELIVERY', responsibleActorId: me.userId });
    expect(after.parcel.deliveredAt).not.toBeNull();
    expect(after.attempts).toEqual([expect.objectContaining({ outcome: 'DELIVERED', actorId: me.userId })]);
    expect(after.history).toEqual([expect.objectContaining({ actorId: me.userId, fromStatus: 'OUT_FOR_DELIVERY', toStatus: 'DELIVERED' })]);
    expect(after.ledger).toEqual([expect.objectContaining({ kind: 'DELIVERY_FEE', amountMinor: -1700n, actorId: me.userId })]);
  });

  it('OD-117: delivered is 409 COD_REQUIRED whenever collectionTotal() > 0, and nothing changes', async () => {
    const cases = [
      { codMinor: 10000n },
      { codMinor: 0n, deliveryFeeMinor: 1500n, feePayer: 'CUSTOMER' },
      { codMinor: 1n, feePayer: 'MERCHANT' },
    ];
    for (const fields of cases) {
      const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', fields);
      const before = await snapshot(parcel.id);
      const response = await post(parcel.id, 'delivered', me.token, { revision: parcel.revision }).expect(409);
      expect(response.body).toMatchObject({ success: false, code: 'COD_REQUIRED' });
      await expectUnchanged(parcel.id, before);
    }
    // A COD parcel can still be started and failed (COD_NOT_AVAILABLE).
    const cod = await shipment(admin, me.workerId, 'ASSIGNED', { codMinor: 5000n });
    await post(cod.id, 'start-delivery', me.token, { revision: cod.revision }).expect(200);
    await post(cod.id, 'failed', me.token, { revision: cod.revision + 1, reason: 'COD_NOT_AVAILABLE' }).expect(200);
  });

  it('failed: stores the OD-120 reason in ParcelAttempt.reason, no ledger entry, no automatic return, custody unchanged', async () => {
    const shop = await merchant(admin);
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', {
      merchantId: shop.id, deliveryFeeMinor: 1500n, feePayer: 'MERCHANT',
    });
    const data = (await post(parcel.id, 'failed', me.token, { revision: parcel.revision, reason: 'WRONG_ADDRESS', note: 'Building demolished' }).expect(200)).body.data;
    expect(data).toMatchObject({ status: 'FAILED_DELIVERY', attemptCount: 1 });
    expect(data.attempts).toEqual([expect.objectContaining({ outcome: 'FAILED', reason: 'WRONG_ADDRESS', note: 'Building demolished' })]);
    const after = await snapshot(parcel.id);
    expect(after.parcel.custody).toBe('DRIVER');
    expect(after.attempts).toEqual([expect.objectContaining({ outcome: 'FAILED', reason: 'WRONG_ADDRESS', actorId: me.userId })]);
    expect(after.history).toEqual([expect.objectContaining({ actorId: me.userId, toStatus: 'FAILED_DELIVERY' })]);
    expect(after.ledger).toHaveLength(0);
    expect(after.returns).toHaveLength(0);
  });

  it('failed: validates the reason enum and requires a note only for OTHER', async () => {
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    const before = await snapshot(parcel.id);
    const invalid: Array<Record<string, unknown>> = [
      {},
      { reason: 'UNREACHABLE' },
      { reason: 'customer_refused' },
      { reason: 'OTHER' },
      { reason: 'OTHER', note: '   ' },
      { reason: 'OTHER', note: 'x'.repeat(1001) },
      { reason: 'DAMAGED', note: 'x'.repeat(1001) },
      { reason: 'DAMAGED', note: 42 },
    ];
    for (const body of invalid) {
      const response = await post(parcel.id, 'failed', me.token, { revision: parcel.revision, ...body });
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(Array.isArray(response.body.message)).toBe(true);
    }
    await expectUnchanged(parcel.id, before);
    const data = (await post(parcel.id, 'failed', me.token, { revision: parcel.revision, reason: 'OTHER', note: 'Gate locked' }).expect(200)).body.data;
    expect(data.attempts[0]).toMatchObject({ reason: 'OTHER', note: 'Gate locked' });
  });

  it('validates revision and note on every action', async () => {
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    for (const action of ACTIONS)
      for (const revision of [undefined, 0, 'x', 1.5]) {
        const response = await post(parcel.id, action, me.token, { ...bodyFor(action, 1), revision });
        expect(response.status, `${action} revision ${String(revision)}`).toBe(400);
      }
    await post(parcel.id, 'delivered', me.token, { revision: parcel.revision, note: 'x'.repeat(1001) }).expect(400);
    await post('not-a-uuid', 'delivered', me.token, { revision: 1 }).expect(400);
  });

  it('409 REVISION_CONFLICT on a stale revision; nothing changes', async () => {
    for (const action of ACTIONS) {
      const parcel = await shipment(admin, me.workerId, action === 'start-delivery' ? 'ASSIGNED' : 'OUT_FOR_DELIVERY');
      const before = await snapshot(parcel.id);
      const response = await post(parcel.id, action, me.token, bodyFor(action, parcel.revision + 1)).expect(409);
      expect(response.body).toMatchObject({ success: false, code: 'REVISION_CONFLICT' });
      await expectUnchanged(parcel.id, before);
    }
  });

  it('two concurrent actions on the same parcel: exactly one winner, the other 409 REVISION_CONFLICT', async () => {
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    const responses = await Promise.all([
      post(parcel.id, 'delivered', me.token, { revision: parcel.revision }),
      post(parcel.id, 'failed', me.token, { revision: parcel.revision, reason: 'DAMAGED' }),
      post(parcel.id, 'delivered', me.token, { revision: parcel.revision }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    for (const loser of responses.filter((r) => r.status === 409))
      expect(loser.body.code).toBe('REVISION_CONFLICT');
    const after = await snapshot(parcel.id);
    expect(after.parcel.revision).toBe(parcel.revision + 1);
    expect(after.parcel.attemptCount).toBe(1);
    expect(after.attempts).toHaveLength(1);
    expect(after.history).toHaveLength(1);
    const assigned = await shipment(admin, me.workerId, 'ASSIGNED');
    const starts = await Promise.all([1, 2].map(() => post(assigned.id, 'start-delivery', me.token, { revision: assigned.revision })));
    expect(starts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await snapshot(assigned.id)).history).toHaveLength(1);
  });

  it('only the assigned driver: other driver, unassigned, other company and unknown parcels are 404 PARCEL_NOT_FOUND', async () => {
    const parcels = [
      await shipment(admin, other.workerId, 'OUT_FOR_DELIVERY'),
      await shipment(admin, null, 'OUT_FOR_DELIVERY'),
      await shipment(foreignAdmin, foreign.workerId, 'OUT_FOR_DELIVERY'),
    ];
    for (const parcel of parcels) {
      const before = await snapshot(parcel.id);
      for (const action of ACTIONS) {
        const response = await post(parcel.id, action, me.token, bodyFor(action, parcel.revision)).expect(404);
        expect(response.body).toMatchObject({ success: false, code: 'PARCEL_NOT_FOUND' });
      }
      await expectUnchanged(parcel.id, before);
    }
    for (const action of ACTIONS)
      expect((await post(randomUUID(), action, me.token, bodyFor(action, 1)).expect(404)).body.code).toBe('PARCEL_NOT_FOUND');
    // The foreign company's own driver can act on it.
    const foreignParcel = parcels[2];
    await post(foreignParcel.id, 'failed', foreign.token, bodyFor('failed', foreignParcel.revision)).expect(200);
  });

  it('staff tokens get 403 DRIVER_REQUIRED; driver tokens get 403 DRIVER_ENDPOINT_ONLY on the staff transition', async () => {
    const staff = await new TokenService(jwt, config).generateAccessToken(admin);
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    const before = await snapshot(parcel.id);
    for (const action of ACTIONS) {
      const response = await post(parcel.id, action, staff, bodyFor(action, parcel.revision)).expect(403);
      expect(response.body.code).toBe('DRIVER_REQUIRED');
    }
    const staffRoute = await request(app.getHttpServer())
      .post(`/parcels/${parcel.id}/transition`)
      .auth(me.token, { type: 'bearer' })
      .send({ status: 'DELIVERED', revision: parcel.revision })
      .expect(403);
    expect(staffRoute.body.code).toBe('DRIVER_ENDPOINT_ONLY');
    await expectUnchanged(parcel.id, before);
  });

  it('OD-118: a suspended driver is read-only (403 DRIVER_SUSPENDED on writes, reads still 200)', async () => {
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
    const before = await snapshot(parcel.id);
    for (const action of ACTIONS) {
      const response = await post(parcel.id, action, me.token, bodyFor(action, parcel.revision)).expect(403);
      expect(response.body.code).toBe('DRIVER_SUSPENDED');
    }
    await expectUnchanged(parcel.id, before);
    await request(app.getHttpServer()).get(`/driver/parcels/${parcel.id}`).auth(me.token, { type: 'bearer' }).expect(200);
    await drivers.setSuspended(admin, me.workerId, false);
    await post(parcel.id, 'delivered', me.token, { revision: parcel.revision }).expect(200);
  });

  it('OD-118: offboarded is 403 DRIVER_OFFBOARDED; revoked access is 401', async () => {
    const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    const before = await snapshot(parcel.id);
    await identity.offboard(admin, me.workerId, false);
    for (const action of ACTIONS) {
      const response = await post(parcel.id, action, me.token, bodyFor(action, parcel.revision)).expect(403);
      expect(response.body.code).toBe('DRIVER_OFFBOARDED');
    }
    const otherParcel = await shipment(admin, other.workerId, 'OUT_FOR_DELIVERY');
    await identity.revokeAccess(admin, other.workerId);
    for (const action of ACTIONS)
      await post(otherParcel.id, action, other.token, bodyFor(action, otherParcel.revision)).expect(401);
    await expectUnchanged(parcel.id, before);
  });

  it('custody, history, attempts and ledger match the staff path for the same transition', async () => {
    const shop = await merchant(admin);
    const fields = { merchantId: shop.id, deliveryFeeMinor: 1500n, serviceFeeMinor: 300n, feePayer: 'MERCHANT' };
    const comparable = async (id: string) => {
      const { parcel, attempts, history, ledger, returns } = await snapshot(id);
      return {
        parcel: {
          status: parcel.status, custody: parcel.custody, locationLabel: parcel.locationLabel,
          locationSource: parcel.locationSource, attemptCount: parcel.attemptCount, revision: parcel.revision,
          delivered: parcel.deliveredAt !== null,
        },
        attempts: attempts.map((a) => ({ outcome: a.outcome, reason: a.reason })),
        history: history.map((h) => ({
          event: h.event, fromStatus: h.fromStatus, toStatus: h.toStatus, custody: h.custody,
          locationLabel: h.locationLabel, note: h.note,
        })),
        ledger: ledger.map((l) => ({ kind: l.kind, amountMinor: l.amountMinor, postingKey: l.postingKey.split(':')[0] })),
        returns: returns.length,
      };
    };
    const scenarios: Array<{ from: Status; action: Action; staff: (id: string, revision: number) => Promise<unknown> }> = [
      { from: 'ASSIGNED', action: 'start-delivery', staff: (id, revision) => operations.transition(admin, id, { status: 'OUT_FOR_DELIVERY', revision }) },
      { from: 'FAILED_DELIVERY', action: 'start-delivery', staff: (id, revision) => operations.transition(admin, id, { status: 'OUT_FOR_DELIVERY', revision }) },
      { from: 'OUT_FOR_DELIVERY', action: 'delivered', staff: (id, revision) => operations.attempt(admin, id, { outcome: 'DELIVERED', revision }) },
      { from: 'OUT_FOR_DELIVERY', action: 'failed', staff: (id, revision) => operations.attempt(admin, id, { outcome: 'FAILED', reason: 'CUSTOMER_UNREACHABLE', revision }) },
    ];
    for (const { from, action, staff } of scenarios) {
      const viaStaff = await shipment(admin, me.workerId, from, fields);
      const viaDriver = await shipment(admin, me.workerId, from, fields);
      await staff(viaStaff.id, viaStaff.revision);
      await post(viaDriver.id, action, me.token, bodyFor(action, viaDriver.revision)).expect(200);
      expect(await comparable(viaDriver.id), `${action} from ${from}`).toEqual(await comparable(viaStaff.id));
      const [staffHistory, driverHistory] = [(await snapshot(viaStaff.id)).history, (await snapshot(viaDriver.id)).history];
      expect(staffHistory[0].actorId).toBe(admin.sub);
      expect(driverHistory[0].actorId).toBe(me.userId);
    }
  });

  it('one action costs the same number of queries for 1 or 20 prior attempts (no N+1)', async () => {
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const count = async (attempts: number) => {
      const parcel = await shipment(admin, me.workerId, 'FAILED_DELIVERY', { attemptCount: attempts });
      for (let i = 0; i < attempts; i++)
        await orm().ParcelAttempt.create({
          companyId: admin.orgId, shipmentId: parcel.id, outcome: 'FAILED', reason: 'DAMAGED', note: null, actorId: admin.sub,
        });
      spy.mockClear();
      const data = (await post(parcel.id, 'start-delivery', me.token, { revision: parcel.revision }).expect(200)).body.data;
      expect(data.attempts).toHaveLength(attempts);
      return spy.mock.calls.length;
    };
    try {
      const one = await count(1);
      const many = await count(20);
      expect(one).toBeGreaterThan(0);
      expect(many).toBe(one);
      expect(many).toBe(QUERIES_PER_ACTION);
    } finally {
      spy.mockRestore();
    }
  });
});
