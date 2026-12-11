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


describe('OD-234 staff moves and the custody switch on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'custody-staff-move-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'custody-staff-move-refresh-secret-0123456789abcdef',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let operations: ParcelOperationsRepository;
  let tokens: TokenService;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  type Signed = { workerId: string; userId: string; token: string };
  let me: Signed, foreign: Signed;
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
    const phone = `05994${String(++phoneSerial).padStart(5, '0')}`;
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
    // Insertion order (OD-210), so at(-1) is the newest row.
    const history = await orm().ShipmentHistory.where({ shipmentId: id }).orderBy([(h) => h.sequence.asc()]).all();
    return { parcel: parcel!, history };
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
    operations = app.get(ParcelOperationsRepository);
    tokens = new TokenService(jwt, config);
  });
  beforeEach(async () => {
    await cleanup();
    admin = await company('Custody fixture');
    foreignAdmin = await company('Foreign custody fixture');
    me = await driver(admin, 'Driver one');
    foreign = await driver(foreignAdmin, 'Foreign driver');
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  const move = async (bearer: string, id: string, custody = 'DRIVER') => {
    const row = await orm().Shipment.where({ id }).first();
    return api().post(`/parcels/${id}/location`).auth(bearer, { type: 'bearer' })
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(bearer).orgId)
      .send({ revision: row!.revision, custody, locationLabel: 'Dock 2', locationSource: 'MANUAL_HANDOFF' })
      .expect(201);
  };
  const details = (bearer: string, id: string) =>
    api().get(`/parcels/${id}`).auth(bearer, { type: 'bearer' })
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(bearer).orgId);
  const hold = (id: string) => orm().ShipmentCustodyHold.where({ shipmentId: id }).first();
  const revisionOf = async (id: string) => (await orm().Shipment.where({ id }).first())!.revision;
  const MOVERS = ['COMPANY_ADMIN', 'OPERATIONS', 'WAREHOUSE'] as const;

  describe('switch off (the default): exactly as before', () => {
    it('a staff move to the driver counts as before for every role; no hold, no custody field, start-delivery works', async () => {
      for (const role of MOVERS) {
        const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
        const bearer = await staff(admin, role);
        await move(bearer, parcel.id);
        const after = await snapshot(parcel.id);
        expect(after.parcel.custody, role).toBe('DRIVER');
        expect(after.history.at(-1), role).toMatchObject({ event: 'CUSTODY_RECORDED', custody: 'DRIVER', source: null });
        expect(await hold(parcel.id), role).toBeNull();
        expect((await pending(me.token).expect(200)).body.data.items.map((i: { parcelId: string }) => i.parcelId), role).not.toContain(parcel.id);
        expect((await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(200)).body.data.result, role).toBe('ALREADY_CONFIRMED');
        const view = (await details(await staff(admin, 'COMPANY_ADMIN'), parcel.id).expect(200)).body.data;
        expect(view, role).not.toHaveProperty('custody');
        await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(200);
      }
    });

    it('a hold left from a switch-on period is ignored once the switch is off', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      await move(await staff(admin, 'OPERATIONS'), parcel.id);
      expect(await hold(parcel.id)).not.toBeNull();
      await setSwitch(admin, false, 200);
      expect((await pending(me.token).expect(200)).body.data.total).toBe(0);
      expect((await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(200)).body.data.result).toBe('ALREADY_CONFIRMED');
      await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(200);
    });
  });

  describe('switch on: a staff move is not a confirmation', () => {
    it('every moving role: the parcel waits for the driver, start-delivery is CUSTODY_REQUIRED, then the driver confirms and starts', async () => {
      await setSwitch(admin, true, 200);
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      for (const role of MOVERS) {
        const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
        await move(await staff(admin, role), parcel.id);
        const after = await snapshot(parcel.id);
        expect(after.parcel.custody, role).toBe('DRIVER');
        // The move is still recorded, with the staff actor.
        expect(after.history.at(-1), role).toMatchObject({ event: 'CUSTODY_RECORDED', custody: 'DRIVER', source: null });
        expect(await hold(parcel.id), role).toMatchObject({ companyId: admin.orgId, status: 'ASSIGNED', attemptCount: 0 });
        expect((await details(adminToken, parcel.id).expect(200)).body.data.custody, role).toEqual({
          state: 'AWAITING_DRIVER', requireCustodyBeforeStart: true, override: null,
        });
        expect((await pending(me.token).expect(200)).body.data.items.map((i: { parcelId: string }) => i.parcelId), role).toContain(parcel.id);
        expect((await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(409)).body.code, role).toBe('CUSTODY_REQUIRED');
        const confirmed = (await confirm(me.token, { trackingNumber: parcel.trackingNumber }).expect(200)).body.data;
        expect(confirmed.result, role).toBe('CONFIRMED');
        expect(await hold(parcel.id), role).toBeNull();
        expect((await details(adminToken, parcel.id).expect(200)).body.data.custody.state, role).toBe('CONFIRMED_BY_DRIVER');
        expect((await snapshot(parcel.id)).history.at(-1), role).toMatchObject({ event: 'PHYSICAL_RECEIPT_CONFIRMED', actorId: me.userId, source: 'MANUAL' });
        await start(me.token, parcel.id, confirmed.revision).expect(200);
      }
    });

    it('a batch confirms a held parcel too; a second confirmation is ALREADY_CONFIRMED', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'FAILED_DELIVERY');
      await move(await staff(admin, 'OPERATIONS'), parcel.id);
      const results = (await batch(me.token, { items: [{ trackingNumber: parcel.trackingNumber }, { trackingNumber: parcel.trackingNumber }] }).expect(200)).body.data.results;
      expect(results.map((r: { result: string }) => r.result)).toEqual(['CONFIRMED', 'ALREADY_CONFIRMED']);
    });

    it('COMPANY_ADMIN override with a reason clears the hold and is shown with the reason and actor; OPERATIONS and WAREHOUSE get 403', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      await move(await staff(admin, 'WAREHOUSE'), parcel.id);
      for (const role of ['OPERATIONS', 'WAREHOUSE'] as const)
        await override(await staff(admin, role), parcel.id, { revision: await revisionOf(parcel.id), reason: 'Not allowed' }).expect(403);
      expect(await hold(parcel.id)).not.toBeNull();
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      await override(adminToken, parcel.id, { revision: await revisionOf(parcel.id), reason: '  Phone lost at the dock  ' }).expect(201);
      expect(await hold(parcel.id)).toBeNull();
      const view = (await details(adminToken, parcel.id).expect(200)).body.data;
      expect(view.custody).toMatchObject({
        state: 'OVERRIDDEN_BY_ADMIN', requireCustodyBeforeStart: true,
        override: { reason: 'Phone lost at the dock', actor: { role: 'COMPANY_ADMIN' } },
      });
      expect(typeof view.custody.override.occurredAt).toBe('string');
      expect((await snapshot(parcel.id)).history.at(-1)).toMatchObject({ event: 'CUSTODY_RECORDED', source: 'ADMIN_OVERRIDE', actorId: admin.sub, note: 'Phone lost at the dock' });
      await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(200);
      // Already held now: a second override is refused.
      const held = await shipment(admin, me.workerId, 'ASSIGNED', { custody: 'DRIVER' });
      await override(adminToken, held.id, { revision: held.revision, reason: 'Again' }).expect(409);
    });

    it('a status change after the move ends the hold (the parcel went out and came back failed)', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      await move(await staff(admin, 'OPERATIONS'), parcel.id);
      await operations.transition(admin, parcel.id, { status: 'OUT_FOR_DELIVERY', revision: await revisionOf(parcel.id) });
      await operations.attempt(admin, parcel.id, { outcome: 'FAILED', reason: 'CUSTOMER_UNREACHABLE', revision: await revisionOf(parcel.id) });
      expect((await details(await staff(admin, 'COMPANY_ADMIN'), parcel.id).expect(200)).body.data.custody.state).not.toBe('AWAITING_DRIVER');
      await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(200);
    });

    it('a staff move to the warehouse is not held; moving back to the driver holds again', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      const ops = await staff(admin, 'OPERATIONS');
      await move(ops, parcel.id);
      await move(ops, parcel.id, 'WAREHOUSE');
      expect((await pending(me.token).expect(200)).body.data.items.map((i: { parcelId: string }) => i.parcelId)).toContain(parcel.id);
      await move(ops, parcel.id);
      expect(await hold(parcel.id)).not.toBeNull();
      expect((await start(me.token, parcel.id, await revisionOf(parcel.id)).expect(409)).body.code).toBe('CUSTODY_REQUIRED');
    });

    it('tenant isolation: another company is unaffected and cannot override or read the parcel', async () => {
      await setSwitch(admin, true, 200);
      const parcel = await shipment(admin, me.workerId, 'ASSIGNED');
      await move(await staff(admin, 'OPERATIONS'), parcel.id);
      const foreignAdminToken = await staff(foreignAdmin, 'COMPANY_ADMIN');
      await override(foreignAdminToken, parcel.id, { revision: await revisionOf(parcel.id), reason: 'Wrong company' }).expect(404);
      await details(foreignAdminToken, parcel.id).expect(404);
      expect(await hold(parcel.id)).not.toBeNull();
      const theirs = await shipment(foreignAdmin, foreign.workerId, 'ASSIGNED');
      await move(await staff(foreignAdmin, 'OPERATIONS'), theirs.id);
      expect(await hold(theirs.id)).toBeNull();
      await start(foreign.token, theirs.id, await revisionOf(theirs.id)).expect(200);
    });

    it('custody field: present when the switch is on or custody events exist, never on driver reads', async () => {
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      const confirmedEarlier = await shipment(admin, me.workerId, 'ASSIGNED');
      await confirm(me.token, { trackingNumber: confirmedEarlier.trackingNumber }).expect(200);
      expect((await details(adminToken, confirmedEarlier.id).expect(200)).body.data.custody).toEqual({
        state: 'CONFIRMED_BY_DRIVER', requireCustodyBeforeStart: false, override: null,
      });
      await setSwitch(admin, true, 200);
      const waiting = await shipment(admin, me.workerId, 'ASSIGNED');
      expect((await details(adminToken, waiting.id).expect(200)).body.data.custody.state).toBe('AWAITING_DRIVER');
      const unassigned = await shipment(admin, null, 'AT_WAREHOUSE');
      expect((await details(adminToken, unassigned.id).expect(200)).body.data.custody.state).toBe('NOT_APPLICABLE');
      const driverView = (await api().get(`/driver/parcels/${waiting.id}`).auth(me.token, { type: 'bearer' }).expect(200)).body.data;
      expect(driverView).not.toHaveProperty('custody');
    });
  });
});
