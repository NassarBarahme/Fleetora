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
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { JWT_ALGORITHM } from '../src/modules/auth/token/token-secrets.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class DriverTasksMailModule {}
Global()(DriverTasksMailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(DriverTasksMailModule);

type Status =
  | 'CREATED'
  | 'ASSIGNED'
  | 'OUT_FOR_DELIVERY'
  | 'FAILED_DELIVERY'
  | 'DELIVERED';

/** Queries one GET /driver/tasks page costs (PR-2 baseline, measured before OD-136). */
const QUERIES_PER_PAGE = 7;

/** DRIVER_API_V1 §3.2 Task keys, exactly. */
const TASK_KEYS = [
  'amountToCollect',
  'attemptCount',
  'currency',
  'destination',
  'destinationArea',
  'destinationLandmark',
  'destinationLocality',
  'kind',
  'latitude',
  'longitude',
  'parcelId',
  'priority',
  'recipientName',
  'recipientPhone',
  'revision',
  'scheduledAt',
  'secondaryPhone',
  'status',
  'trackingNumber',
];
const DETAIL_KEYS = [
  ...TASK_KEYS,
  'attempts',
  'customerNotes',
  'description',
  'instructions',
  'merchantName',
  'pieces',
  'weight',
].sort();

describe('Driver API v1 PR-2 reads (OD-115..OD-118) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-tasks-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-tasks-refresh-secret-0123456789abcdef',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let drivers: DriversService;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  let me: { workerId: string; token: string };
  let other: { workerId: string; token: string };
  let foreign: { workerId: string; token: string };
  let phoneSerial = 0;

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

  /** A Worker with an activated driver account, signed in. */
  async function driver(owner: TokenPayload, name: string) {
    const phone = `05991${String(++phoneSerial).padStart(5, '0')}`;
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
    return { workerId: worker.id, token: session.accessToken };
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
      trackingNumber: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)),
      recipientName: 'Fictional recipient',
      recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia Street',
      destinationLocality: 'Nablus',
      destinationArea: 'Rafidia',
      currency: 'ILS',
      codMinor: 0n,
      ...fields,
    });
  }

  const get = (path: string, bearer: string) =>
    request(app.getHttpServer()).get(path).auth(bearer, { type: 'bearer' });
  const tasks = (bearer: string, query: Record<string, string | number> = {}) =>
    get('/driver/tasks', bearer).query(query);

  async function cleanup() {
    guard.assertVerified();
    const orm = prisma.db.orm.public;
    for (const companyId of companies) {
      await orm.ParcelAttempt.where({ companyId }).deleteAll();
      await orm.Shipment.where({ companyId }).deleteAll();
      await orm.DeliveryZone.where({ companyId }).deleteAll();
      await orm.MerchantPlan.where({ companyId }).deleteAll();
      await orm.Merchant.where({ companyId }).deleteAll();
      await orm.DriverAccessEvent.where({ companyId }).deleteAll();
      await orm.DriverInvitation.where({ companyId }).deleteAll();
      await orm.DriverAccount.where({ companyId }).deleteAll();
      await orm.Worker.where({ companyId }).deleteAll();
      await orm.User.where({ companyId }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: companyId });
      await orm.Company.where({ id: companyId }).delete();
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
        DriverTasksMailModule,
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
  });
  beforeEach(async () => {
    await cleanup();
    admin = await company('Driver tasks fixture');
    foreignAdmin = await company('Foreign driver tasks fixture');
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

  it('lists only my open tasks (ASSIGNED, OUT_FOR_DELIVERY, FAILED_DELIVERY) in the §3.2 shape', async () => {
    const assigned = await shipment(admin, me.workerId, 'ASSIGNED', { priority: 'URGENT', latitude: 32.22, longitude: 35.26 });
    await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    await shipment(admin, me.workerId, 'FAILED_DELIVERY');
    await shipment(admin, me.workerId, 'DELIVERED');
    await shipment(admin, null, 'CREATED');
    await shipment(admin, other.workerId, 'ASSIGNED');
    await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED');
    const body = (await tasks(me.token).expect(200)).body.data;
    expect(body).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect(body.items).toHaveLength(3);
    expect(new Set(body.items.map((t: { status: string }) => t.status))).toEqual(
      new Set(['ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY']),
    );
    const first = body.items.find((t: { parcelId: string }) => t.parcelId === assigned.id);
    expect(Object.keys(first).sort()).toEqual(TASK_KEYS);
    expect(first).toMatchObject({
      kind: 'DELIVERY',
      status: 'ASSIGNED',
      priority: 'URGENT',
      recipientPhone: '+970599123456',
      destinationLocality: 'Nablus',
      latitude: 32.22,
      longitude: 35.26,
      amountToCollect: '0.00',
      currency: 'ILS',
      attemptCount: 0,
      scheduledAt: null,
      revision: assigned.revision,
    });
    // Merchant pricing, fees and other drivers never leave the server.
    const text = JSON.stringify(body);
    for (const leak of ['deliveryFee', 'serviceFee', 'codAmount', 'feePayer', 'merchantId', 'companyId', 'workerId', other.workerId])
      expect(text).not.toContain(leak);
  });

  it('filters by status and rejects statuses outside the task list', async () => {
    await shipment(admin, me.workerId, 'ASSIGNED');
    const out = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
    const body = (await tasks(me.token, { status: 'OUT_FOR_DELIVERY' }).expect(200)).body.data;
    expect(body.total).toBe(1);
    expect(body.items.map((t: { parcelId: string }) => t.parcelId)).toEqual([out.id]);
    for (const status of ['DELIVERED', 'CREATED', 'assigned', 'x'])
      await tasks(me.token, { status }).expect(400);
  });

  it('pages with total, page and pageSize; enforces 1 ≤ page and 1 ≤ pageSize ≤ 100', async () => {
    for (let i = 0; i < 5; i++) await shipment(admin, me.workerId, 'ASSIGNED');
    const all = (await tasks(me.token).expect(200)).body.data.items.map((t: { parcelId: string }) => t.parcelId);
    const second = (await tasks(me.token, { page: 2, pageSize: 2 }).expect(200)).body.data;
    expect(second).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(second.items.map((t: { parcelId: string }) => t.parcelId)).toEqual(all.slice(2, 4));
    const beyond = (await tasks(me.token, { page: 9, pageSize: 2 }).expect(200)).body.data;
    expect(beyond).toMatchObject({ items: [], total: 5, page: 9 });
    expect((await tasks(me.token, { pageSize: 100 }).expect(200)).body.data.pageSize).toBe(100);
    const outOfBounds: Array<{ name: string; query: Record<string, string | number> }> = [
      { name: 'page below 1', query: { page: 0 } },
      { name: 'pageSize below 1', query: { pageSize: 0 } },
      { name: 'pageSize above 100', query: { pageSize: 101 } },
      { name: 'non-numeric page', query: { page: 'x' } },
      { name: 'fractional pageSize', query: { pageSize: 2.5 } },
    ];
    for (const { name, query } of outOfBounds)
      expect((await tasks(me.token, query)).status, name).toBe(400);
  });

  it('amountToCollect is collectionTotal(): LEGACY adds customer-paid fees, FINAL_INCLUSIVE never does', async () => {
    const legacyCustomer = await shipment(admin, me.workerId, 'ASSIGNED', {
      codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'CUSTOMER',
    });
    const legacyMerchant = await shipment(admin, me.workerId, 'ASSIGNED', {
      codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'MERCHANT',
    });
    const zone = await prisma.db.orm.public.DeliveryZone.create({ companyId: admin.orgId, name: 'Fixture zone', city: 'Nablus', baseFeeMinor: 2000n });
    const plan = await prisma.db.orm.public.MerchantPlan.create({ companyId: admin.orgId, name: 'Fixture plan' });
    const finalInclusive = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', {
      pricingMode: 'FINAL_INCLUSIVE', collectionMode: 'COD', codMinor: 15000n,
      deliveryZoneId: zone.id, pricingPlanId: plan.id, pricingPlanVersion: '1',
      baseDeliveryFeeMinor: 2000n, discountMinor: 0n, promotionDiscountMinor: 0n,
      deliveryFeeMinor: 2000n, serviceFeeMinor: 0n, feePayer: 'MERCHANT',
    });
    const prepaid = await shipment(admin, me.workerId, 'ASSIGNED');
    const items: { parcelId: string; amountToCollect: string }[] = (await tasks(me.token).expect(200)).body.data.items;
    const amountOf = (id: string) => items.find((t) => t.parcelId === id)?.amountToCollect;
    expect(amountOf(legacyCustomer.id)).toBe('117.00');
    expect(amountOf(legacyMerchant.id)).toBe('100.00');
    expect(amountOf(finalInclusive.id)).toBe('150.00');
    expect(amountOf(prepaid.id)).toBe('0.00');
    const detail = (await get(`/driver/parcels/${legacyCustomer.id}`, me.token).expect(200)).body.data;
    expect(detail.amountToCollect).toBe('117.00');
  });

  it('returns my parcel detail with merchant name and attempts, and nothing else', async () => {
    const merchant = await prisma.db.orm.public.Merchant.create({
      companyId: admin.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567',
      pickupAddress: 'Pickup address', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
    const parcel = await shipment(admin, me.workerId, 'FAILED_DELIVERY', {
      merchantId: merchant.id, pieces: 2, weight: 1.5, description: 'Books',
      instructions: 'Ring twice', customerNotes: 'After 5 PM', attemptCount: 1,
    });
    await prisma.db.orm.public.ParcelAttempt.create({
      companyId: admin.orgId, shipmentId: parcel.id, outcome: 'FAILED', reason: 'UNREACHABLE', note: 'No answer', actorId: admin.sub,
    });
    const detail = (await get(`/driver/parcels/${parcel.id}`, me.token).expect(200)).body.data;
    expect(Object.keys(detail).sort()).toEqual(DETAIL_KEYS);
    expect(detail).toMatchObject({
      parcelId: parcel.id, status: 'FAILED_DELIVERY', merchantName: 'Fictional boutique',
      pieces: 2, weight: 1.5, description: 'Books', instructions: 'Ring twice', customerNotes: 'After 5 PM',
      attemptCount: 1,
    });
    expect(detail.attempts).toHaveLength(1);
    expect(Object.keys(detail.attempts[0]).sort()).toEqual(['createdAt', 'note', 'outcome', 'reason']);
    expect(detail.attempts[0]).toMatchObject({ outcome: 'FAILED', reason: 'UNREACHABLE', note: 'No answer' });
    expect(detail.attempts[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(JSON.stringify(detail)).not.toMatch(/deliveryFee|actorId|merchantId|companyId|workerId/);
  });

  it('another driver\'s parcel and another company\'s parcel are 404 PARCEL_NOT_FOUND', async () => {
    const others = await shipment(admin, other.workerId, 'ASSIGNED');
    const unassigned = await shipment(admin, null, 'CREATED');
    const foreignParcel = await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED');
    for (const id of [others.id, unassigned.id, foreignParcel.id, randomUUID()]) {
      const response = await get(`/driver/parcels/${id}`, me.token).expect(404);
      expect(response.body).toMatchObject({ success: false, code: 'PARCEL_NOT_FOUND' });
    }
    // The foreign company's own driver reads it; mine never appears in theirs.
    await get(`/driver/parcels/${foreignParcel.id}`, foreign.token).expect(200);
    await shipment(admin, me.workerId, 'ASSIGNED');
    expect((await tasks(foreign.token).expect(200)).body.data.items.map((t: { parcelId: string }) => t.parcelId)).toEqual([foreignParcel.id]);
    await get('/driver/parcels/not-a-uuid', me.token).expect(400);
  });

  it('staff tokens get 403 DRIVER_REQUIRED on both reads', async () => {
    const staff = await new TokenService(jwt, config).generateAccessToken(admin);
    const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
    for (const path of ['/driver/tasks', `/driver/parcels/${parcel.id}`]) {
      const response = await get(path, staff).expect(403);
      expect(response.body.code).toBe('DRIVER_REQUIRED');
    }
  });

  it('OD-118: a suspended driver can still read', async () => {
    const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
    await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
    expect((await tasks(me.token).expect(200)).body.data.total).toBe(1);
    await get(`/driver/parcels/${parcel.id}`, me.token).expect(200);
  });

  it('OD-118: an offboarded driver is denied with 403 DRIVER_OFFBOARDED', async () => {
    const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
    await identity.offboard(admin, me.workerId, false);
    for (const path of ['/driver/tasks', `/driver/parcels/${parcel.id}`]) {
      const response = await get(path, me.token).expect(403);
      expect(response.body.code).toBe('DRIVER_OFFBOARDED');
    }
  });

  it('revoked access and expired or missing tokens are 401', async () => {
    const expired = jwt.sign(
      { ...(jwt.decode(me.token) as Record<string, unknown>), iat: Math.floor(Date.now() / 1000) - 3600, exp: Math.floor(Date.now() / 1000) - 60 },
      { secret: config.get('ACCESS_TOKEN_SECRET'), algorithm: JWT_ALGORITHM },
    );
    await tasks(expired).expect(401);
    await request(app.getHttpServer()).get('/driver/tasks').expect(401);
    await identity.revokeAccess(admin, me.workerId);
    await tasks(me.token).expect(401);
    await get(`/driver/parcels/${randomUUID()}`, me.token).expect(401);
  });

  it('one page costs the same number of queries for 1 or 25 tasks (no N+1)', async () => {
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const count = async () => {
      spy.mockClear();
      await tasks(me.token, { pageSize: 25 }).expect(200);
      return spy.mock.calls.length;
    };
    try {
      await shipment(admin, me.workerId, 'ASSIGNED');
      const one = await count();
      for (let i = 0; i < 24; i++) await shipment(admin, me.workerId, 'ASSIGNED');
      const many = await count();
      expect(one).toBeGreaterThan(0);
      expect(many).toBe(one);
      // Pinned to the PR-2 count (auth + account + page queries): OD-136 adds none.
      expect(many).toBe(QUERIES_PER_PAGE);
    } finally {
      spy.mockRestore();
    }
  });

  describe('OD-136 ordering: priority rank, then createdAt, then id', () => {
    const at = (minutes: number) => Temporal.Instant.from('2026-12-01T08:00:00Z').add({ minutes });
    /** Six open tasks covering every rank, createdAt ties and id tie-breaks. */
    async function fixture() {
      const make = (priority: 'NORMAL' | 'HIGH' | 'URGENT', minutes: number, status: 'ASSIGNED' | 'OUT_FOR_DELIVERY' | 'FAILED_DELIVERY' = 'ASSIGNED') =>
        shipment(admin, me.workerId, status, { priority, createdAt: at(minutes) });
      const rows = [
        await make('NORMAL', 0),
        await make('URGENT', 30, 'OUT_FOR_DELIVERY'),
        await make('HIGH', 20),
        await make('URGENT', 10),
        await make('NORMAL', 0, 'OUT_FOR_DELIVERY'),
        await make('HIGH', -5, 'FAILED_DELIVERY'),
      ];
      const rank = { URGENT: 0, HIGH: 1, NORMAL: 2 } as const;
      // Expected order computed independently of the server: rank, createdAt, id.
      const expected = [...rows].sort((a, b) =>
        rank[a.priority] - rank[b.priority] ||
        Temporal.Instant.compare(a.createdAt, b.createdAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
      return { rows, expected };
    }
    const ids = (body: { items: { parcelId: string }[] }) => body.items.map((t) => t.parcelId);

    it('orders URGENT, HIGH, NORMAL, then oldest first, then by id on exact ties', async () => {
      const { expected } = await fixture();
      const body = (await tasks(me.token).expect(200)).body.data;
      expect(ids(body)).toEqual(expected.map((row) => row.id));
      expect(body.items.map((t: { priority: string }) => t.priority)).toEqual([
        'URGENT', 'URGENT', 'HIGH', 'HIGH', 'NORMAL', 'NORMAL',
      ]);
    });

    it('pages exactly with pageSize 2: no duplicates, no gaps, same order', async () => {
      const { expected } = await fixture();
      const pages = [];
      for (const page of [1, 2, 3]) {
        const body = (await tasks(me.token, { page, pageSize: 2 }).expect(200)).body.data;
        expect(body).toMatchObject({ total: 6, page, pageSize: 2 });
        expect(body.items).toHaveLength(2);
        pages.push(...ids(body));
      }
      expect(pages).toEqual(expected.map((row) => row.id));
      expect(new Set(pages).size).toBe(6);
      expect((await tasks(me.token, { page: 4, pageSize: 2 }).expect(200)).body.data).toMatchObject({ items: [], total: 6 });
    });

    it('keeps the order inside a status filter', async () => {
      const { expected } = await fixture();
      const out = expected.filter((row) => row.status === 'OUT_FOR_DELIVERY');
      const body = (await tasks(me.token, { status: 'OUT_FOR_DELIVERY' }).expect(200)).body.data;
      expect(body.total).toBe(2);
      expect(ids(body)).toEqual(out.map((row) => row.id));
    });
  });
});
