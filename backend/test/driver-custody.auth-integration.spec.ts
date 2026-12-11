import { randomUUID } from 'node:crypto';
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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { generateTrackingNumber } from '../src/common/tracking-number.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { ParcelRow } from '../src/modules/parcels/parcel-store.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class CustodyMailModule {}
Global()(CustodyMailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(CustodyMailModule);

type Status = ParcelRow['status'];
type StaffRole = 'COMPANY_ADMIN' | 'OPERATIONS' | 'WAREHOUSE' | 'ACCOUNTANT';

/** OD-230: the compact pending item; never a phone, street, coordinates, money or HQ data. */
const PENDING_KEYS = [
  'destinationArea', 'destinationLocality', 'parcelId', 'pieces', 'priority',
  'recipientName', 'revision', 'status', 'trackingNumber',
].sort();

/** A tracking number that is valid (Luhn) and is not stored anywhere. */
function unusedValidNumber() {
  return generateTrackingNumber();
}
/** One digit changed in the check position: the Luhn check fails. */
function wrongCheckDigit(valid: string) {
  const last = Number(valid.at(-1));
  return valid.slice(0, -1) + String((last + 1) % 10);
}

describe('OD-229..OD-233 driver custody confirmation on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-custody-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-custody-refresh-secret-0123456789abcdef',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let drivers: DriversService;
  let operations: ParcelOperationsRepository;
  let tokens: TokenService;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  type Signed = { workerId: string; userId: string; token: string };
  let me: Signed, other: Signed, foreign: Signed;
  let phoneSerial = 0;

  const orm = () => prisma.db.orm.public;
  const api = () => request(app.getHttpServer());

  async function company(name: string): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id,
      fullName: `${name} administrator`,
      email: `${randomUUID()}@example.invalid`,
      role: 'COMPANY_ADMIN',
      password: randomUUID(),
      isActive: true,
      isEmailVerified: true,
    });
    return { sub: user.id, orgId: row.id, email: user.email ?? '', role: 'COMPANY_ADMIN' };
  }

  async function staff(owner: TokenPayload, role: StaffRole) {
    if (role === 'COMPANY_ADMIN') return tokens.generateAccessToken(owner);
    const user = await prisma.User.create({
      companyId: owner.orgId,
      fullName: `Fixture ${role.toLowerCase()}`,
      email: `${randomUUID()}@example.invalid`,
      role,
      password: randomUUID(),
      isActive: true,
      isEmailVerified: true,
    });
    return tokens.generateAccessToken({ sub: user.id, orgId: owner.orgId, email: user.email ?? '', role });
  }

  async function driver(owner: TokenPayload, name: string): Promise<Signed> {
    const phone = `05993${String(++phoneSerial).padStart(5, '0')}`;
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
      custody: status === 'OUT_FOR_DELIVERY' ? 'DRIVER' : 'WAREHOUSE',
      trackingNumber: generateTrackingNumber(),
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

  const pending = (bearer: string, query = '') =>
    api().get(`/driver/custody/pending${query}`).auth(bearer, { type: 'bearer' });
  const confirm = (bearer: string, body: Record<string, unknown>) =>
    api().post('/driver/custody/confirm').auth(bearer, { type: 'bearer' }).send(body);
  const batch = (bearer: string, body: Record<string, unknown>) =>
    api().post('/driver/custody/confirm-batch').auth(bearer, { type: 'bearer' }).send(body);
  const start = (bearer: string, id: string, revision: number) =>
    api().post(`/driver/parcels/${id}/start-delivery`).auth(bearer, { type: 'bearer' }).send({ revision });
  const override = (bearer: string, id: string, body: Record<string, unknown>) =>
    api().post(`/parcels/${id}/custody-override`).auth(bearer, { type: 'bearer' })
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(bearer).orgId)
      .send(body);
  const setSwitch = async (owner: TokenPayload, value: unknown, status: number, bearer?: string) => {
    const row = await orm().Company.where({ id: owner.orgId }).first();
    return api()
      .patch('/company/settings/custody')
      .auth(bearer ?? (await tokens.generateAccessToken(owner)), { type: 'bearer' })
      .set('x-fleetora-company-context', owner.orgId)
      .send({ revision: row!.revision, requireCustodyBeforeStart: value })
      .expect(status);
  };

  async function snapshot(id: string) {
    const parcel = await orm().Shipment.where({ id }).first();
    const history = await orm().ShipmentHistory.where({ shipmentId: id }).all();
    return { parcel: parcel!, history };
  }
  async function expectUnchanged(id: string, before: Awaited<ReturnType<typeof snapshot>>) {
    const after = await snapshot(id);
    expect(after.parcel.status).toBe(before.parcel.status);
    expect(after.parcel.revision).toBe(before.parcel.revision);
    expect(after.parcel.custody).toBe(before.parcel.custody);
    expect(after.history).toHaveLength(before.history.length);
  }

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().ParcelAttempt.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length)
        await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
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
        CustodyMailModule,
        AuthModule,
        CompaniesModule,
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
    tokens = new TokenService(jwt, config);
  });
  beforeEach(async () => {
    await cleanup();
    admin = await company('Custody fixture');
    foreignAdmin = await company('Foreign custody fixture');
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

  describe('GET /driver/custody/pending', () => {
    it('lists only this driver\'s ASSIGNED and FAILED_DELIVERY parcels not yet in DRIVER custody, in the OD-136 order, minimized', async () => {
      const normal = await shipment(admin, me.workerId, 'ASSIGNED');
      const urgent = await shipment(admin, me.workerId, 'ASSIGNED', { priority: 'URGENT', custody: 'COMPANY' });
      const failedBack = await shipment(admin, me.workerId, 'FAILED_DELIVERY');
      await shipment(admin, me.workerId, 'FAILED_DELIVERY', { custody: 'DRIVER' });
      await shipment(admin, me.workerId, 'ASSIGNED', { custody: 'DRIVER' });
      await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
      await shipment(admin, me.workerId, 'DELIVERED', { custody: 'CUSTOMER' });
      await shipment(admin, other.workerId, 'ASSIGNED');
      await shipment(admin, null, 'AT_WAREHOUSE');
      await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED');
      const body = (await pending(me.token).expect(200)).body.data;
      expect(body).toMatchObject({ total: 3, page: 1 });
      expect(body.items.map((item: { parcelId: string }) => item.parcelId)).toEqual([urgent.id, normal.id, failedBack.id]);
      for (const item of body.items) expect(Object.keys(item).sort()).toEqual(PENDING_KEYS);
      expect(body.items[0]).toMatchObject({
        trackingNumber: urgent.trackingNumber, status: 'ASSIGNED', priority: 'URGENT',
        recipientName: 'Fictional recipient', destinationLocality: 'Nablus', destinationArea: 'Rafidia',
        pieces: 1, revision: urgent.revision,
      });
      const paged = (await pending(me.token, '?page=2&pageSize=2').expect(200)).body.data;
      expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(paged.items.map((item: { parcelId: string }) => item.parcelId)).toEqual([failedBack.id]);
      await pending(me.token, '?pageSize=101').expect(400);
    });

    it('is a read: a suspended driver may use it (OD-118); offboarded 403, staff 403 DRIVER_REQUIRED, no token 401', async () => {
      await shipment(admin, me.workerId, 'ASSIGNED');
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      expect((await pending(me.token).expect(200)).body.data.total).toBe(1);
      expect((await pending(await staff(admin, 'COMPANY_ADMIN')).expect(403)).body.code).toBe('DRIVER_REQUIRED');
      await api().get('/driver/custody/pending').expect(401);
      await identity.offboard(admin, other.workerId, false);
      expect((await pending(other.token).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    });
  });

  describe('POST /driver/custody/confirm', () => {
    it('CONFIRMED: DRIVER custody, status kept, revision + 1, one history row with the driver, an instant and source MANUAL', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = Date.now();
      const data = (await confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision }).expect(200)).body.data;
      expect(data).toEqual({
        result: 'CONFIRMED', trackingNumber: parcel.trackingNumber, parcelId: parcel.id, revision: parcel.revision + 1,
      });
      const after = await snapshot(parcel.id);
      expect(after.parcel).toMatchObject({
        status: 'ASSIGNED', custody: 'DRIVER', revision: parcel.revision + 1, responsibleActorId: me.userId,
      });
      expect(after.history).toHaveLength(1);
      expect(after.history[0]).toMatchObject({
        event: 'PHYSICAL_RECEIPT_CONFIRMED', actorId: me.userId, fromStatus: 'ASSIGNED', toStatus: 'ASSIGNED',
        custody: 'DRIVER', source: 'MANUAL', note: null,
      });
      const at = Date.parse(after.history[0].occurredAt.toString());
      expect(at).toBeGreaterThanOrEqual(before - 5000);
      expect(after.history[0].occurredAt.toString()).toMatch(/Z$/);
      expect((await pending(me.token).expect(200)).body.data.total).toBe(0);
    });

    it('normalizes spaces, dashes, case and Arabic-Indic digits; revision is optional', async () => {
      for (const format of [(n: string) => `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`, (n: string) => `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`, (n: string) => n.replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d)))]) {
        const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
        const data = (await confirm(me.token, { trackingNumber: format(parcel.trackingNumber!) }).expect(200)).body.data;
        expect(data).toMatchObject({ result: 'CONFIRMED', parcelId: parcel.id, trackingNumber: parcel.trackingNumber });
      }
    });

    it('accepts legacy FL- numbers (OD-27, OD-168) case-insensitively, ignoring spaces and dashes', async () => {
      const suffix = randomUUID().slice(0, 6).toUpperCase();
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED', { trackingNumber: `FL-${suffix}` });
      const data = (await confirm(me.token, { trackingNumber: ` fl ${suffix.toLowerCase().split('').join('-')} ` }).expect(200)).body.data;
      expect(data).toMatchObject({ result: 'CONFIRMED', parcelId: parcel.id, trackingNumber: `FL-${suffix}` });
    });

    it('idempotent replay: ALREADY_CONFIRMED with the current revision, even with the old revision; nothing more is written', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      await confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision }).expect(200);
      const before = await snapshot(parcel.id);
      for (let i = 0; i < 2; i++) {
        const data = (await confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision }).expect(200)).body.data;
        expect(data).toEqual({ result: 'ALREADY_CONFIRMED', trackingNumber: parcel.trackingNumber, parcelId: parcel.id, revision: parcel.revision + 1 });
      }
      await expectUnchanged(parcel.id, before);
      // A parcel already out for delivery is in this driver's custody.
      const out = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
      expect((await confirm(me.token, { trackingNumber: out.trackingNumber }).expect(200)).body.data.result).toBe('ALREADY_CONFIRMED');
    });

    it('400 INVALID_NUMBER: wrong check digit, too short, too long, leading zero, other text; nothing is looked up', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      for (const trackingNumber of [wrongCheckDigit(parcel.trackingNumber!), parcel.trackingNumber!.slice(0, 9), parcel.trackingNumber + '0', '0' + parcel.trackingNumber!.slice(1), 'ABC-123', 'FL-']) {
        const response = await confirm(me.token, { trackingNumber }).expect(400);
        expect(response.body, trackingNumber).toMatchObject({ success: false, code: 'INVALID_NUMBER' });
      }
      await expectUnchanged(parcel.id, before);
      for (const body of [{}, { trackingNumber: 42 }, { trackingNumber: 'x'.repeat(65) }, { trackingNumber: parcel.trackingNumber, revision: 0 }, { trackingNumber: parcel.trackingNumber, source: 'CAMERA' }])
        expect((await confirm(me.token, body)).status, JSON.stringify(body)).toBe(400);
    });

    it('404 NOT_FOUND_OR_NOT_YOURS is identical for another driver\'s, an unassigned, a foreign and a non-existent parcel', async () => {
      const others = [
        await shipment(admin, other.workerId, 'ASSIGNED'),
        await shipment(admin, null, 'AT_WAREHOUSE'),
        await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED'),
      ];
      const bodies: unknown[] = [];
      for (const parcel of others) {
        const before = await snapshot(parcel.id);
        const response = await confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision }).expect(404);
        bodies.push({ ...response.body, timestamp: undefined });
        await expectUnchanged(parcel.id, before);
      }
      const missing = await confirm(me.token, { trackingNumber: unusedValidNumber() }).expect(404);
      bodies.push({ ...missing.body, timestamp: undefined });
      expect(bodies[0]).toMatchObject({ success: false, code: 'NOT_FOUND_OR_NOT_YOURS' });
      for (const body of bodies) expect(body).toEqual(bodies[0]);
      // The owners can still confirm their own.
      await confirm(other.token, { trackingNumber: others[0].trackingNumber }).expect(200);
      await confirm(foreign.token, { trackingNumber: others[2].trackingNumber }).expect(200);
    });

    it('409 NOT_READY for this driver\'s parcel in a status that cannot be received; nothing changes', async () => {
      for (const status of ['DELIVERED', 'RETURN_IN_PROGRESS', 'CANCELLED'] as const) {
        const parcel = await shipment(admin, me.workerId, status, { custody: status === 'DELIVERED' ? 'CUSTOMER' : 'WAREHOUSE' });
        const before = await snapshot(parcel.id);
        const response = await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(409);
        expect(response.body, status).toMatchObject({ success: false, code: 'NOT_READY' });
        await expectUnchanged(parcel.id, before);
      }
    });

    it('409 REVISION_CONFLICT on a stale revision; concurrent confirmations write exactly once', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      expect((await confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision + 1 }).expect(409)).body.code).toBe('REVISION_CONFLICT');
      await expectUnchanged(parcel.id, before);
      const responses = await Promise.all([1, 2, 3].map(() => confirm(me.token, { trackingNumber: parcel.trackingNumber, revision: parcel.revision })));
      expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(responses.map((r) => r.body.data.result).sort()).toEqual(['ALREADY_CONFIRMED', 'ALREADY_CONFIRMED', 'CONFIRMED']);
      const after = await snapshot(parcel.id);
      expect(after.parcel.revision).toBe(parcel.revision + 1);
      expect(after.history).toHaveLength(1);
    });

    it('OD-118: a suspended driver gets 403 DRIVER_SUSPENDED; offboarded 403; staff 403 DRIVER_REQUIRED', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      expect((await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
      expect((await batch(me.token, { items: [{ trackingNumber: parcel.trackingNumber }] }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
      await expectUnchanged(parcel.id, before);
      await drivers.setSuspended(admin, me.workerId, false);
      await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(200);
      const mine = await shipment(admin, other.workerId, 'ASSIGNED');
      await identity.offboard(admin, other.workerId, false);
      expect((await confirm(other.token, { trackingNumber: mine.trackingNumber }).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
      expect((await confirm(await staff(admin, 'COMPANY_ADMIN'), { trackingNumber: mine.trackingNumber }).expect(403)).body.code).toBe('DRIVER_REQUIRED');
    });
  });

  describe('POST /driver/custody/confirm-batch', () => {
    it('returns one result per item in order, with every result code, and writes only the confirmed ones', async () => {
      const ready = await shipment(admin, me.workerId, 'ASSIGNED');
      const done = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
      const notMine = await shipment(admin, other.workerId, 'ASSIGNED');
      const closed = await shipment(admin, me.workerId, 'DELIVERED', { custody: 'CUSTOMER' });
      const stale = await shipment(admin, me.workerId, 'FAILED_DELIVERY');
      const legacy = await shipment(admin, me.workerId, 'ASSIGNED', { trackingNumber: `FL-${randomUUID().slice(0, 4).toUpperCase()}` });
      const data = (await batch(me.token, {
        items: [
          { trackingNumber: ready.trackingNumber, revision: ready.revision },
          { trackingNumber: done.trackingNumber },
          { trackingNumber: notMine.trackingNumber },
          { trackingNumber: unusedValidNumber() },
          { trackingNumber: wrongCheckDigit(ready.trackingNumber!) },
          { trackingNumber: closed.trackingNumber },
          { trackingNumber: stale.trackingNumber, revision: stale.revision + 5 },
          { trackingNumber: legacy.trackingNumber!.toLowerCase() },
          { trackingNumber: ready.trackingNumber },
        ],
      }).expect(200)).body.data;
      expect(data.results.map((r: { result: string }) => r.result)).toEqual([
        'CONFIRMED', 'ALREADY_CONFIRMED', 'NOT_FOUND_OR_NOT_YOURS', 'NOT_FOUND_OR_NOT_YOURS',
        'INVALID_NUMBER', 'NOT_READY', 'REVISION_CONFLICT', 'CONFIRMED', 'ALREADY_CONFIRMED',
      ]);
      expect(data.confirmed).toBe(2);
      expect(data.results[0]).toEqual({ trackingNumber: ready.trackingNumber, result: 'CONFIRMED', parcelId: ready.id, revision: ready.revision + 1 });
      // Not found or not yours never names the parcel, so it cannot be told apart from a missing one.
      expect(data.results[2]).toEqual({ trackingNumber: notMine.trackingNumber, result: 'NOT_FOUND_OR_NOT_YOURS', parcelId: null, revision: null });
      expect(data.results[3]).toEqual({ trackingNumber: data.results[3].trackingNumber, result: 'NOT_FOUND_OR_NOT_YOURS', parcelId: null, revision: null });
      expect(data.results[4]).toMatchObject({ result: 'INVALID_NUMBER', parcelId: null, revision: null });
      expect(data.results[6]).toMatchObject({ result: 'REVISION_CONFLICT', parcelId: stale.id, revision: stale.revision });
      expect((await snapshot(notMine.id)).parcel.custody).toBe('WAREHOUSE');
      expect((await snapshot(stale.id)).history).toHaveLength(0);
      expect((await snapshot(ready.id)).history).toHaveLength(1);
      expect((await snapshot(legacy.id)).parcel.custody).toBe('DRIVER');
    });

    it('validates the request: 1..25 items, strings only, no unknown source', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const items = (n: number) => Array.from({ length: n }, () => ({ trackingNumber: parcel.trackingNumber }));
      await batch(me.token, { items: [] }).expect(400);
      await batch(me.token, { items: items(26) }).expect(400);
      await batch(me.token, {}).expect(400);
      await batch(me.token, { items: [{ trackingNumber: 7 }] }).expect(400);
      await batch(me.token, { items: items(1), source: 'CAMERA' }).expect(400);
      const data = (await batch(me.token, { items: items(25), source: 'MANUAL' }).expect(200)).body.data;
      expect(data.results).toHaveLength(25);
      expect(data.confirmed).toBe(1);
    });
  });

  describe('company switch requireCustodyBeforeStart (OD-232)', () => {
    it('defaults to off: start-delivery of an unconfirmed parcel works exactly as before (OD-116)', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      expect((await orm().Company.where({ id: admin.orgId }).first())!.requireCustodyBeforeStart).toBe(false);
      const data = (await start(me.token, parcel.id, parcel.revision).expect(200)).body.data;
      expect(data).toMatchObject({ status: 'OUT_FOR_DELIVERY', revision: parcel.revision + 1 });
      const after = await snapshot(parcel.id);
      expect(after.parcel.custody).toBe('DRIVER');
      expect(after.history).toEqual([expect.objectContaining({ event: 'STATUS_CHANGED', source: null })]);
    });

    it('on: 409 CUSTODY_REQUIRED for an unconfirmed parcel, then 200 after the confirmation; other companies are unaffected', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      const refused = await start(me.token, parcel.id, parcel.revision).expect(409);
      expect(refused.body).toMatchObject({ success: false, code: 'CUSTODY_REQUIRED' });
      await expectUnchanged(parcel.id, before);
      // The status check still comes first.
      const out = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
      expect((await start(me.token, out.id, out.revision).expect(409)).body.code).toBe('INVALID_TRANSITION');
      const confirmed = (await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(200)).body.data;
      await start(me.token, parcel.id, confirmed.revision).expect(200);
      // A failed parcel the driver still holds restarts without a new confirmation.
      const held = await shipment(admin, me.workerId, 'FAILED_DELIVERY', { custody: 'DRIVER' });
      await start(me.token, held.id, held.revision).expect(200);
      const foreignParcel = await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED');
      await start(foreign.token, foreignParcel.id, foreignParcel.revision).expect(200);
      // Off again: the old behavior is back.
      await setSwitch(admin, false, 200);
      const again = await shipment(admin, me.workerId, 'ASSIGNED');
      await start(me.token, again.id, again.revision).expect(200);
    });

    it('is exposed to the driver in GET /driver/app-config flags, per company', async () => {
      const flags = async (bearer: string) =>
        (await api().get('/driver/app-config').auth(bearer, { type: 'bearer' }).expect(200)).body.data.flags;
      expect(await flags(me.token)).toEqual({ codDeliveryEnabled: false, requireCustodyBeforeStart: false });
      await setSwitch(admin, true, 200);
      expect(await flags(me.token)).toEqual({ codDeliveryEnabled: false, requireCustodyBeforeStart: true });
      expect((await flags(foreign.token)).requireCustodyBeforeStart).toBe(false);
    });

    it('PATCH /company/settings/custody: COMPANY_ADMIN only, revision-checked, boolean only, audited; GET /company/profile shows it', async () => {
      const response = await setSwitch(admin, true, 200);
      expect(response.body.data.company).toMatchObject({ id: admin.orgId, requireCustodyBeforeStart: true });
      const events = await orm().CompanyAccessEvent.where({ companyId: admin.orgId, action: 'COMPANY_CUSTODY_SETTING_CHANGED' }).all();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actorId: admin.sub, details: expect.objectContaining({ requireCustodyBeforeStart: true }) });
      const adminToken = await tokens.generateAccessToken(admin);
      const profile = await api().get('/company/profile').auth(adminToken, { type: 'bearer' }).expect(200);
      expect(profile.body.data.company.requireCustodyBeforeStart).toBe(true);
      for (const role of ['OPERATIONS', 'WAREHOUSE', 'ACCOUNTANT'] as const)
        await setSwitch(admin, false, 403, await staff(admin, role));
      expect((await setSwitch(admin, false, 403, me.token)).body.code).toBe('DRIVER_ENDPOINT_ONLY');
      for (const value of ['true', 1, null, undefined]) await setSwitch(admin, value, 400);
      await api().patch('/company/settings/custody').auth(adminToken, { type: 'bearer' }).set('x-fleetora-company-context', admin.orgId)
        .send({ revision: 1, requireCustodyBeforeStart: false, name: 'Renamed' }).expect(400);
      await api().patch('/company/settings/custody').auth(adminToken, { type: 'bearer' }).set('x-fleetora-company-context', admin.orgId)
        .send({ revision: 1, requireCustodyBeforeStart: false }).expect(409);
      // Another company's context header is refused; the token decides.
      await api().patch('/company/settings/custody').auth(adminToken, { type: 'bearer' }).set('x-fleetora-company-context', foreignAdmin.orgId)
        .send({ revision: (await orm().Company.where({ id: admin.orgId }).first())!.revision, requireCustodyBeforeStart: false }).expect((res) => expect([400, 403]).toContain(res.status));
      expect((await orm().Company.where({ id: foreignAdmin.orgId }).first())!.requireCustodyBeforeStart).toBe(false);
      expect((await orm().Company.where({ id: admin.orgId }).first())!.requireCustodyBeforeStart).toBe(true);
    });
  });

  describe('POST /parcels/:id/custody-override (OD-231)', () => {
    it('COMPANY_ADMIN with a reason: DRIVER custody for the assigned driver, history CUSTODY_RECORDED with the reason and source ADMIN_OVERRIDE', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      const data = (await override(adminToken, parcel.id, { revision: parcel.revision, reason: '  Driver phone is broken  ' }).expect(201)).body.data;
      expect(data.parcel).toMatchObject({ id: parcel.id, custody: 'DRIVER', status: 'ASSIGNED', revision: parcel.revision + 1 });
      const after = await snapshot(parcel.id);
      expect(after.history).toEqual([expect.objectContaining({
        event: 'CUSTODY_RECORDED', actorId: admin.sub, custody: 'DRIVER', note: 'Driver phone is broken', source: 'ADMIN_OVERRIDE',
      })]);
      const details = await operations.details(admin, parcel.id);
      expect(details.events).toEqual([expect.objectContaining({
        event: 'CUSTODY_RECORDED', custody: 'DRIVER', note: 'Driver phone is broken', source: 'ADMIN_OVERRIDE',
      })]);
      // The driver sees the parcel as confirmed and may start (switch on).
      expect((await pending(me.token).expect(200)).body.data.total).toBe(0);
      await setSwitch(admin, true, 200);
      await start(me.token, parcel.id, parcel.revision + 1).expect(200);
    });

    it('requires a reason of 1..500 characters after trimming; nothing changes otherwise', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      for (const body of [{ revision: parcel.revision }, { revision: parcel.revision, reason: '   ' }, { revision: parcel.revision, reason: 'x'.repeat(501) }, { revision: parcel.revision, reason: 5 }, { reason: 'Valid' }])
        expect((await override(adminToken, parcel.id, body)).status, JSON.stringify(body)).toBe(400);
      await expectUnchanged(parcel.id, before);
      await override(adminToken, parcel.id, { revision: parcel.revision, reason: 'x'.repeat(500) }).expect(201);
    });

    it('other roles 403, drivers 403 DRIVER_ENDPOINT_ONLY, another company 404, and the state rules hold', async () => {
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const before = await snapshot(parcel.id);
      for (const role of ['OPERATIONS', 'WAREHOUSE', 'ACCOUNTANT'] as const)
        await override(await staff(admin, role), parcel.id, { revision: parcel.revision, reason: 'Not allowed' }).expect(403);
      expect((await override(me.token, parcel.id, { revision: parcel.revision, reason: 'Not allowed' }).expect(403)).body.code).toBe('DRIVER_ENDPOINT_ONLY');
      await override(await staff(foreignAdmin, 'COMPANY_ADMIN'), parcel.id, { revision: parcel.revision, reason: 'Wrong company' }).expect(404);
      await expectUnchanged(parcel.id, before);
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      await override(adminToken, parcel.id, { revision: parcel.revision + 1, reason: 'Stale' }).expect(409);
      const unassigned = await shipment(admin, null, 'AT_WAREHOUSE');
      await override(adminToken, unassigned.id, { revision: unassigned.revision, reason: 'No driver' }).expect(409);
      const held = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY');
      await override(adminToken, held.id, { revision: held.revision, reason: 'Already held' }).expect(409);
      const delivered = await shipment(admin, me.workerId, 'DELIVERED', { custody: 'CUSTOMER' });
      await override(adminToken, delivered.id, { revision: delivered.revision, reason: 'Closed' }).expect(409);
      await expectUnchanged(parcel.id, before);
    });
  });
});
