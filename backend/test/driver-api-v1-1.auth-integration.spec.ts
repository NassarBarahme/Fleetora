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
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { addBusinessDays, businessDate } from '../src/common/business-time.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class DriverV11MailModule {}
Global()(DriverV11MailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(DriverV11MailModule);

type Status = 'CREATED' | 'ASSIGNED' | 'OUT_FOR_DELIVERY' | 'FAILED_DELIVERY' | 'DELIVERED';
type Driver = { workerId: string; userId: string; token: string };

/** DRIVER_API_V1 v1.1 HistoryItem keys, exactly (data minimization). */
const HISTORY_KEYS = [
  'amountToCollect',
  'collectedAmount',
  'collectionMethod',
  'currency',
  'destinationArea',
  'destinationLocality',
  'failureReason',
  'finalizedAt',
  'id',
  'parcelId',
  'recipientName',
  'status',
  'trackingNumber',
];

/** Queries one GET /driver/tasks page costs (driver-tasks spec, PR-2 baseline). */
const QUERIES_PER_PAGE = 7;

const baseModules = () => [
  ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
  PrismaModule,
  DriverV11MailModule,
  AuthModule,
  DriverIdentityModule,
  DriversModule,
];

describe('Driver API v1.1 (history, search, day summary, app config) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const base = {
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-v11-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-v11-refresh-secret-0123456789abcdef',
  };
  const config = new ConfigService({
    ...base,
    DRIVER_APP_MIN_VERSION_ANDROID: '1.2.0',
    DRIVER_APP_LATEST_VERSION_ANDROID: '1.4.0+12',
    DRIVER_APP_MIN_VERSION_IOS: '',
    DRIVER_COD_DELIVERY_ENABLED: 'false',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let drivers: DriversService;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  let me: Driver, other: Driver, foreign: Driver;
  let merchantId: string;
  let phoneSerial = 0;
  let trackingSerial = 0;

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

  async function driver(owner: TokenPayload, name: string): Promise<Driver> {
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
    return { workerId: worker.id, userId: session.user.id, token: session.accessToken };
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
      trackingNumber: `9${String(++trackingSerial).padStart(9, '0')}`,
      recipientName: 'Fictional recipient',
      recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia, Al-Quds Street',
      destinationLocality: 'Nablus',
      destinationArea: 'Rafidia',
      destinationLandmark: 'Near the bakery',
      latitude: 32.22,
      longitude: 35.26,
      currency: 'ILS',
      codMinor: 0n,
      ...fields,
    });
  }

  /** An outcome recorded by `actorId` at `at` (the driver API writes these rows). */
  function attempt(
    owner: TokenPayload,
    shipmentId: string,
    actorId: string,
    outcome: 'DELIVERED' | 'FAILED',
    at: Temporal.Instant,
    reason: string | null = outcome === 'FAILED' ? 'CUSTOMER_UNREACHABLE' : null,
  ) {
    return prisma.db.orm.public.ParcelAttempt.create({
      companyId: owner.orgId,
      shipmentId,
      outcome,
      reason,
      note: 'Private note',
      actorId,
      createdAt: at,
    });
  }

  function collection(
    owner: TokenPayload,
    shipmentId: string,
    by: Driver,
    amountMinor: bigint,
    at: Temporal.Instant,
  ) {
    return prisma.db.orm.public.CodCollection.create({
      companyId: owner.orgId,
      shipmentId,
      merchantId,
      workerId: by.workerId,
      currency: 'ILS',
      amountMinor,
      goodsMinor: amountMinor,
      method: 'CASH',
      recordedBy: by.userId,
      collectedAt: at,
    });
  }

  const get = (path: string, bearer: string) =>
    request(app.getHttpServer()).get(path).auth(bearer, { type: 'bearer' });
  const tasks = (bearer: string, query: Record<string, string | number> = {}) =>
    get('/driver/tasks', bearer).query(query);
  const history = (bearer: string, query: Record<string, string | number> = {}) =>
    get('/driver/tasks/history', bearer).query(query);
  const summary = (bearer: string, query: Record<string, string> = {}) =>
    get('/driver/summary/day', bearer).query(query);

  const today = () => businessDate(Temporal.Now.instant());
  /** An instant at `HH:MM` Asia/Hebron on a business date. */
  const local = (date: string, time: string) =>
    Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime('Asia/Hebron').toInstant();
  const ids = (body: { items: { parcelId?: string; id?: string }[] }, key: 'id' | 'parcelId' = 'parcelId') =>
    body.items.map((item) => item[key]);

  async function cleanup() {
    guard.assertVerified();
    const orm = prisma.db.orm.public;
    for (const companyId of companies) {
      await orm.CodCollection.where({ companyId }).deleteAll();
      await orm.ParcelAttempt.where({ companyId }).deleteAll();
      await orm.Shipment.where({ companyId }).deleteAll();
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
    const module = await Test.createTestingModule({ imports: baseModules() })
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
    config.set('DRIVER_COD_DELIVERY_ENABLED', 'false');
    admin = await company('Driver v1.1 fixture');
    foreignAdmin = await company('Foreign driver v1.1 fixture');
    me = await driver(admin, 'Driver one');
    other = await driver(admin, 'Driver two');
    foreign = await driver(foreignAdmin, 'Foreign driver');
    merchantId = (
      await prisma.db.orm.public.Merchant.create({
        companyId: admin.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567',
        pickupAddress: 'Pickup address', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n,
        returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
      })
    ).id;
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  describe('GET /driver/tasks/history', () => {
    it('lists only my recorded outcomes, minimized, with my collection and the failure reason', async () => {
      const day = today();
      const delivered = await shipment(admin, me.workerId, 'DELIVERED', {
        merchantId, codMinor: 48000n, recipientName: 'سارة', trackingNumber: 'FL-19F4AB',
      });
      const failed = await shipment(admin, me.workerId, 'FAILED_DELIVERY', { attemptCount: 1 });
      const othersParcel = await shipment(admin, other.workerId, 'DELIVERED');
      const staffRecorded = await shipment(admin, me.workerId, 'DELIVERED');
      const foreignParcel = await shipment(foreignAdmin, foreign.workerId, 'DELIVERED');
      await attempt(admin, delivered.id, me.userId, 'DELIVERED', local(day, '00:10'));
      await collection(admin, delivered.id, me, 48000n, local(day, '00:10'));
      await attempt(admin, failed.id, me.userId, 'FAILED', local(day, '00:05'), 'WRONG_ADDRESS');
      await attempt(admin, othersParcel.id, other.userId, 'DELIVERED', local(day, '00:07'));
      await attempt(admin, staffRecorded.id, admin.sub, 'DELIVERED', local(day, '00:08'));
      await attempt(foreignAdmin, foreignParcel.id, foreign.userId, 'DELIVERED', local(day, '00:09'));

      const body = (await history(me.token).expect(200)).body.data;
      expect(body).toMatchObject({
        total: 2,
        totals: { all: 2, delivered: 1, failed: 1 },
        page: 1,
        pageSize: 25,
        to: day,
        from: addBusinessDays(day, -29),
      });
      expect(ids(body)).toEqual([delivered.id, failed.id]);
      for (const item of body.items) expect(Object.keys(item).sort()).toEqual(HISTORY_KEYS);
      expect(body.items[0]).toMatchObject({
        status: 'DELIVERED',
        trackingNumber: 'FL-19F4AB',
        recipientName: 'سارة',
        destinationLocality: 'Nablus',
        destinationArea: 'Rafidia',
        amountToCollect: '480.00',
        currency: 'ILS',
        collectedAmount: '480.00',
        collectionMethod: 'CASH',
        failureReason: null,
      });
      expect(Temporal.Instant.compare(Temporal.Instant.from(body.items[0].finalizedAt), local(day, '00:10'))).toBe(0);
      expect(body.items[1]).toMatchObject({
        status: 'FAILED_DELIVERY',
        amountToCollect: '0.00',
        collectedAmount: null,
        collectionMethod: null,
        failureReason: 'WRONG_ADDRESS',
      });
      // No phone, street, landmark, coordinates, notes, merchant, fees or HQ data.
      const text = JSON.stringify(body);
      for (const leak of ['+970599123456', 'Al-Quds', 'bakery', '32.22', '35.26', 'Private note', 'Fictional boutique',
        'recipientPhone', 'destination"', 'latitude', 'headquarters', 'deliveryFee', 'merchant', 'workerId', 'companyId'])
        expect(text).not.toContain(leak);
      // Other drivers and other companies see none of mine.
      expect((await history(other.token).expect(200)).body.data.totals.all).toBe(1);
      expect(ids((await history(foreign.token).expect(200)).body.data)).toEqual([foreignParcel.id]);
    });

    it('orders newest first with id as the tie-break and pages exactly', async () => {
      const day = today();
      const same = local(day, '00:01');
      const parcels = [];
      for (let i = 0; i < 5; i++) {
        const parcel = await shipment(admin, me.workerId, 'DELIVERED');
        const row = await attempt(admin, parcel.id, me.userId, 'DELIVERED', i < 3 ? same : local(day, `00:0${i}`).add({ seconds: 30 }));
        parcels.push({ attempt: row.id, at: row.createdAt });
      }
      const expected = [...parcels]
        .sort((a, b) => -Temporal.Instant.compare(a.at, b.at) || (a.attempt < b.attempt ? 1 : a.attempt > b.attempt ? -1 : 0))
        .map((row) => row.attempt);
      const pages: string[] = [];
      for (const page of [1, 2, 3]) {
        const body = (await history(me.token, { page, pageSize: 2 }).expect(200)).body.data;
        expect(body).toMatchObject({ total: 5, page, pageSize: 2 });
        pages.push(...(ids(body, 'id') as string[]));
      }
      expect(pages).toEqual(expected);
      expect(new Set(pages).size).toBe(5);
    });

    it('filters by status with totals for the whole filter and rejects other statuses', async () => {
      const day = today();
      for (const outcome of ['DELIVERED', 'FAILED', 'FAILED'] as const) {
        const parcel = await shipment(admin, me.workerId, outcome === 'DELIVERED' ? 'DELIVERED' : 'FAILED_DELIVERY');
        await attempt(admin, parcel.id, me.userId, outcome, local(day, '00:01'));
      }
      const failed = (await history(me.token, { status: 'FAILED_DELIVERY' }).expect(200)).body.data;
      expect(failed).toMatchObject({ total: 2, totals: { all: 3, delivered: 1, failed: 2 } });
      expect(failed.items.every((item: { status: string }) => item.status === 'FAILED_DELIVERY')).toBe(true);
      expect((await history(me.token, { status: 'DELIVERED' }).expect(200)).body.data.total).toBe(1);
      for (const status of ['ASSIGNED', 'FAILED', 'delivered']) await history(me.token, { status }).expect(400);
    });

    it('uses business dates: 30 days by default, inclusive bounds, 90 days at most', async () => {
      const day = today();
      const recent = await shipment(admin, me.workerId, 'DELIVERED');
      const old = await shipment(admin, me.workerId, 'DELIVERED');
      const edge = await shipment(admin, me.workerId, 'DELIVERED');
      await attempt(admin, recent.id, me.userId, 'DELIVERED', local(day, '00:01'));
      await attempt(admin, old.id, me.userId, 'DELIVERED', local(addBusinessDays(day, -40), '12:00'));
      // 23:59 local on the first day of the default window is inside it.
      await attempt(admin, edge.id, me.userId, 'DELIVERED', local(addBusinessDays(day, -29), '23:59'));
      expect(ids((await history(me.token).expect(200)).body.data)).toEqual([recent.id, edge.id]);
      const explicit = (await history(me.token, { from: addBusinessDays(day, -45), to: addBusinessDays(day, -35) }).expect(200)).body.data;
      expect(ids(explicit)).toEqual([old.id]);
      expect((await history(me.token, { from: addBusinessDays(day, -89), to: day }).expect(200)).body.data.total).toBe(3);
      const tooLarge = await history(me.token, { from: addBusinessDays(day, -90), to: day }).expect(400);
      expect(tooLarge.body).toMatchObject({ success: false, code: 'HISTORY_RANGE_TOO_LARGE', details: { maxDays: 90 } });
      expect((await history(me.token, { from: day, to: addBusinessDays(day, -1) }).expect(400)).body.code).toBe('INVALID_DATE_RANGE');
      expect((await history(me.token, { from: '2026-02-30', to: '2026-03-01' }).expect(400)).body.code).toBe('INVALID_DATE');
      for (const bad of ['11/12/2026', '2026-1-01', 'today']) await history(me.token, { from: bad }).expect(400);
    });

    it('searches tracking, name, locality and area, never phone or street', async () => {
      const day = today();
      const target = await shipment(admin, me.workerId, 'DELIVERED', {
        trackingNumber: '5448604107', recipientName: 'أحمَد الخطيب', destinationLocality: 'Jenin', destinationArea: 'Al-Marah',
        recipientPhone: '+970599887766', destination: 'Jenin, Al-Marah, Sikka Street',
      });
      const noise = await shipment(admin, me.workerId, 'DELIVERED');
      await attempt(admin, target.id, me.userId, 'DELIVERED', local(day, '00:02'));
      await attempt(admin, noise.id, me.userId, 'DELIVERED', local(day, '00:01'));
      for (const q of ['544 860 4107', '544860', '5448-6041', 'احمد', 'الخطيب', 'jenin', 'al-marah', 'Marah'])
        expect(ids((await history(me.token, { q }).expect(200)).body.data), q).toEqual([target.id]);
      for (const q of ['7766', '0599887766', 'Sikka'])
        expect((await history(me.token, { q }).expect(200)).body.data.total, q).toBe(0);
      for (const q of ['a', ' a ', 'x'.repeat(65)]) await history(me.token, { q }).expect(400);
    });

    it('OD-118: suspended drivers read; offboarded 403; staff 403; revoked 401', async () => {
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      await history(me.token).expect(200);
      const staff = await new TokenService(jwt, config).generateAccessToken(admin);
      expect((await history(staff).expect(403)).body.code).toBe('DRIVER_REQUIRED');
      await identity.offboard(admin, me.workerId, false);
      expect((await history(me.token).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
      await identity.revokeAccess(admin, other.workerId);
      await history(other.token).expect(401);
    });
  });

  describe('GET /driver/tasks?q= (server search)', () => {
    it('matches every documented form within my own open tasks', async () => {
      const target = await shipment(admin, me.workerId, 'ASSIGNED', {
        trackingNumber: '5448604107', recipientName: 'فاطِمة أبو عيشة', recipientPhone: '+970599887766',
        destinationLocality: 'Hebron', destinationArea: 'Ras al-Joura', destination: 'Hebron, Ras al-Joura, Salam Street',
      });
      const legacy = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', { trackingNumber: 'FL-19F4-77AB', recipientName: 'John Smith' });
      await shipment(admin, me.workerId, 'FAILED_DELIVERY');
      // Same values for another driver, another company and a closed parcel: never matched.
      await shipment(admin, other.workerId, 'ASSIGNED', { trackingNumber: '5448604115', recipientName: 'فاطمة', recipientPhone: '+970599887766' });
      await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED', { recipientName: 'فاطمة', recipientPhone: '+970599887766' });
      await shipment(admin, me.workerId, 'DELIVERED', { recipientName: 'فاطمة' });
      const cases: Array<[string, string[]]> = [
        ['544 860 4107', [target.id]],
        ['544860', [target.id]],
        ['5448-6041', [target.id]],
        ['FL-19F4', [legacy.id]],
        ['fl19f477ab', [legacy.id]],
        ['فاطمه', [target.id]],
        ['ابو عيشه', [target.id]],
        ['JOHN smith', [legacy.id]],
        ['7766', [target.id]],
        ['059 988 7766', [target.id]],
        ['+970599887766', [target.id]],
        ['٧٧٦٦', [target.id]],
        ['hebron', [target.id]],
        ['al-joura', [target.id]],
        ['Salam Street', [target.id]],
        ['zz', []],
      ];
      for (const [q, expected] of cases) {
        const body = (await tasks(me.token, { q }).expect(200)).body.data;
        expect(ids(body), q).toEqual(expected);
        expect(body.total, q).toBe(expected.length);
      }
      // A 3-digit number is not a phone suffix.
      expect((await tasks(me.token, { q: '766' }).expect(200)).body.data.total).toBe(0);
      expect((await tasks(other.token, { q: 'فاطمه' }).expect(200)).body.data.total).toBe(1);
    });

    it('works with the status filter, OD-136 order and paging, and validates q', async () => {
      const make = (status: 'ASSIGNED' | 'OUT_FOR_DELIVERY', name: string, minutes: number) =>
        shipment(admin, me.workerId, status, { recipientName: name, createdAt: Temporal.Instant.from('2026-12-01T08:00:00Z').add({ minutes }) });
      const a = await make('ASSIGNED', 'Nour Haddad', 0);
      const b = await make('ASSIGNED', 'Nour Saleh', 1);
      const c = await make('OUT_FOR_DELIVERY', 'Nour Odeh', 2);
      await make('ASSIGNED', 'Rami', 3);
      expect(ids((await tasks(me.token, { q: 'nour' }).expect(200)).body.data)).toEqual([a.id, b.id, c.id]);
      const assigned = (await tasks(me.token, { q: 'nour', status: 'ASSIGNED', page: 2, pageSize: 1 }).expect(200)).body.data;
      expect(assigned).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(ids(assigned)).toEqual([b.id]);
      expect((await tasks(me.token, { q: 'nour', status: 'OUT_FOR_DELIVERY' }).expect(200)).body.data.total).toBe(1);
      for (const q of ['n', '   ', ' n ', 'x'.repeat(65)]) await tasks(me.token, { q }).expect(400);
      expect((await tasks(me.token, { q: '  nour  ' }).expect(200)).body.data.total).toBe(3);
      expect((await tasks(me.token).expect(200)).body.data.total).toBe(4);
    });

    it('costs no extra query and stays bounded by my rows', async () => {
      await shipment(admin, me.workerId, 'ASSIGNED', { recipientName: 'Query count' });
      const spy = vi.spyOn(pg.Client.prototype, 'query');
      try {
        spy.mockClear();
        await tasks(me.token, { q: 'query' }).expect(200);
        expect(spy.mock.calls.length).toBe(QUERIES_PER_PAGE);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('GET /driver/summary/day', () => {
    it('counts open work now and my outcomes and collections that day, money as strings', async () => {
      const day = today();
      // Open: two COD (legacy customer-paid fees count) and one prepaid.
      await shipment(admin, me.workerId, 'ASSIGNED', { codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n, feePayer: 'CUSTOMER' });
      await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', { codMinor: 5050n });
      await shipment(admin, me.workerId, 'FAILED_DELIVERY', { codMinor: 2000n });
      await shipment(admin, me.workerId, 'ASSIGNED');
      // Done today: one COD delivery, one prepaid delivery, one failure.
      const cod = await shipment(admin, me.workerId, 'DELIVERED', { merchantId, codMinor: 48000n });
      const prepaid = await shipment(admin, me.workerId, 'DELIVERED');
      const failed = await shipment(admin, me.workerId, 'FAILED_DELIVERY');
      await attempt(admin, cod.id, me.userId, 'DELIVERED', local(day, '00:20'));
      await collection(admin, cod.id, me, 48000n, local(day, '00:20'));
      await attempt(admin, prepaid.id, me.userId, 'DELIVERED', local(day, '00:21'));
      await attempt(admin, failed.id, me.userId, 'FAILED', local(day, '00:22'));
      // Another driver's work never counts.
      const theirs = await shipment(admin, other.workerId, 'DELIVERED', { merchantId, codMinor: 9900n });
      await attempt(admin, theirs.id, other.userId, 'DELIVERED', local(day, '00:23'));
      await collection(admin, theirs.id, other, 9900n, local(day, '00:23'));
      await shipment(admin, other.workerId, 'ASSIGNED', { codMinor: 7777n });

      const body = (await summary(me.token).expect(200)).body.data;
      expect(body).toEqual({
        date: day,
        timeZone: 'Asia/Hebron',
        assigned: 2,
        outForDelivery: 1,
        deliveredToday: 2,
        failedToday: 1,
        cod: { currency: 'ILS', expectedOpen: '187.50', collectedToday: '480.00', codDeliveriesToday: 1 },
      });
    });

    it('splits days at local midnight (23:30 and 00:30 Asia/Hebron)', async () => {
      const day = '2026-12-01', next = '2026-12-02';
      const late = await shipment(admin, me.workerId, 'DELIVERED', { merchantId, codMinor: 1000n });
      const early = await shipment(admin, me.workerId, 'DELIVERED', { merchantId, codMinor: 2000n });
      await attempt(admin, late.id, me.userId, 'DELIVERED', local(day, '23:30'));
      await collection(admin, late.id, me, 1000n, local(day, '23:30'));
      await attempt(admin, early.id, me.userId, 'DELIVERED', local(next, '00:30'));
      await collection(admin, early.id, me, 2000n, local(next, '00:30'));
      const first = (await summary(me.token, { date: day }).expect(200)).body.data;
      const second = (await summary(me.token, { date: next }).expect(200)).body.data;
      expect(first).toMatchObject({ date: day, deliveredToday: 1, cod: { collectedToday: '10.00', codDeliveriesToday: 1 } });
      expect(second).toMatchObject({ date: next, deliveredToday: 1, cod: { collectedToday: '20.00', codDeliveriesToday: 1 } });
      // The same instants in the history: 00:30 on the 2nd belongs to the 2nd only.
      expect(ids((await history(me.token, { from: next, to: next }).expect(200)).body.data)).toEqual([early.id]);
    });

    it('returns zeros for a day without activity and validates the date', async () => {
      expect((await summary(me.token, { date: '2026-11-15' }).expect(200)).body.data).toEqual({
        date: '2026-11-15',
        timeZone: 'Asia/Hebron',
        assigned: 0,
        outForDelivery: 0,
        deliveredToday: 0,
        failedToday: 0,
        cod: { currency: 'ILS', expectedOpen: '0.00', collectedToday: '0.00', codDeliveriesToday: 0 },
      });
      for (const date of ['2026-13-01', '15/11/2026', 'today']) await summary(me.token, { date }).expect(400);
    });

    it('OD-118: suspended drivers read; offboarded 403; staff 403', async () => {
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      await summary(me.token).expect(200);
      const staff = await new TokenService(jwt, config).generateAccessToken(admin);
      expect((await summary(staff).expect(403)).body.code).toBe('DRIVER_REQUIRED');
      await identity.offboard(admin, me.workerId, false);
      expect((await summary(me.token).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    });
  });

  describe('GET /driver/app-config', () => {
    it('returns versions per platform and the real COD flag, privately cacheable for 5 minutes', async () => {
      const response = await get('/driver/app-config', me.token).expect(200);
      expect(response.headers['cache-control']).toBe('private, max-age=300');
      expect(response.body.data).toEqual({
        android: { minSupportedVersion: '1.2.0', latestVersion: '1.4.0+12' },
        ios: { minSupportedVersion: null, latestVersion: null },
        // OD-232 adds the company custody switch (additive; default off).
        flags: { codDeliveryEnabled: false, requireCustodyBeforeStart: false },
      });
      config.set('DRIVER_COD_DELIVERY_ENABLED', 'true');
      expect((await get('/driver/app-config', me.token).expect(200)).body.data.flags).toEqual({ codDeliveryEnabled: true, requireCustodyBeforeStart: false });
    });

    it('is readable while suspended or offboarded; staff 403; revoked 401', async () => {
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      await get('/driver/app-config', me.token).expect(200);
      await identity.offboard(admin, me.workerId, false);
      await get('/driver/app-config', me.token).expect(200);
      const staff = await new TokenService(jwt, config).generateAccessToken(admin);
      expect((await get('/driver/app-config', staff).expect(403)).body.code).toBe('DRIVER_REQUIRED');
      await identity.revokeAccess(admin, other.workerId);
      await get('/driver/app-config', other.token).expect(401);
    });

    it('an invalid version stops startup', async () => {
      const invalid = new ConfigService({ ...base, DRIVER_APP_MIN_VERSION_IOS: '1.2' });
      await expect(
        Test.createTestingModule({ imports: baseModules() })
          .overrideProvider(ConfigService)
          .useValue(invalid)
          .overrideProvider(PrismaService)
          .useValue(prisma)
          .compile(),
      ).rejects.toThrow(/DRIVER_APP_MIN_VERSION_IOS must be a semantic version/);
    });
  });
});
