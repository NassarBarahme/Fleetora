import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Temporal } from 'temporal-polyfill';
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
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { FleetModule } from '../src/modules/fleet/fleet.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class DriverLocationMailModule {}
Global()(DriverLocationMailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(DriverLocationMailModule);

const ORIGIN = 'https://fleetora.example.invalid';
const FRESHNESS_MS = 45_000;
/**
 * Statements one accepted point costs (guard auth, verifier, company gate,
 * worker lock, re-verify under the lock, state read, update, re-read).
 */
const QUERIES_PER_POINT = 24;
/** Statements one GET /driver/location/sharing costs (guard auth, verifier, worker, state). */
const QUERIES_PER_STATE_READ = 11;

describe('Driver API v1 PR-4 location sharing (OD-118, OD-121, OD-38) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: ORIGIN,
    ACCESS_TOKEN_SECRET: 'driver-location-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-location-refresh-secret-0123456789abcdef',
  });
  const jwt = new JwtService();
  let app: INestApplication;
  let prisma: PrismaService;
  let identity: DriverIdentityService;
  let login: DriverAuthService;
  let drivers: DriversService;
  type Owner = { actor: TokenPayload; token: string };
  type Signed = { workerId: string; userId: string; token: string };
  let admin: Owner, foreignAdmin: Owner;
  let me: Signed, other: Signed, foreign: Signed;
  let phoneSerial = 0;

  const orm = () => prisma.db.orm.public;
  const api = () => request(app.getHttpServer());

  async function company(name: string): Promise<Owner> {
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
    const actor: TokenPayload = { sub: user.id, orgId: row.id, email: '', role: 'COMPANY_ADMIN' };
    return { actor, token: await new TokenService(jwt, config).generateAccessToken(actor) };
  }

  async function driver(owner: Owner, name: string): Promise<Signed> {
    const phone = `05993${String(++phoneSerial).padStart(5, '0')}`;
    const worker = await prisma.Worker.create({
      companyId: owner.actor.orgId,
      fullName: name,
      phone,
      status: 'OFFLINE',
    });
    const issued = await identity.issue(owner.actor, worker.id);
    const token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!;
    await identity.accept({ token, password });
    const session = await login.signin(phone, password);
    const account = await orm().DriverAccount.where({ workerId: worker.id }).first();
    return { workerId: worker.id, userId: account!.userId, token: session.accessToken };
  }

  const start = (bearer: string, body: unknown) =>
    api().post('/driver/location/sharing').auth(bearer, { type: 'bearer' }).send(body as object);
  const stop = (bearer: string, sessionId: string) =>
    api().delete(`/driver/location/sharing/${sessionId}`).auth(bearer, { type: 'bearer' });
  const send = (bearer: string, body: unknown) =>
    api().post('/driver/location').auth(bearer, { type: 'bearer' }).send(body as object);
  const snapshot = async (owner: Owner) =>
    (await api().get('/fleet/locations').auth(owner.token, { type: 'bearer' }).expect(200)).body.data;

  function point(sessionId: string, sequence: number, fields: Record<string, unknown> = {}) {
    return {
      sessionId,
      sequence,
      latitude: 31.9,
      longitude: 35.2,
      capturedAt: new Date().toISOString(),
      accuracy: 8,
      speed: 4,
      heading: 90,
      ...fields,
    };
  }

  async function sharing(signed: Signed) {
    const response = await start(signed.token, { consent: true, expectedRevision: 0 }).expect(200);
    return response.body.data as { sessionId: string; revision: number; sharing: boolean };
  }

  async function state(workerId: string) {
    return orm().DriverTrackingState.where({ workerId }).first();
  }

  /** Moves the last accepted point into the past so the 2 s interval allows the next one. */
  async function age(workerId: string, ms: number) {
    const at = Temporal.Instant.fromEpochMilliseconds(Date.now() - ms);
    await orm().DriverTrackingState.where({ workerId }).update({ receivedAt: at, capturedAt: at });
  }

  async function socketFor(owner: Owner) {
    const ticket = (
      await api()
        .post('/fleet/socket-ticket')
        .auth(owner.token, { type: 'bearer' })
        .set('X-Fleetora-Company-Context', owner.actor.orgId)
        .expect(201)
    ).body.data.ticket;
    const socket: Socket = io(`${await app.getUrl()}/fleet`, {
      transports: ['websocket'],
      extraHeaders: { Origin: ORIGIN },
      auth: { ticket },
      autoConnect: false,
      reconnection: false,
    });
    const events: Array<{ name: string; data: Record<string, unknown> }> = [];
    socket.onAny((name: string, data: Record<string, unknown>) => events.push({ name, data }));
    await new Promise<void>((resolve, reject) => {
      socket.once('fleet:ready', () => resolve());
      socket.once('connect_error', reject);
      socket.connect();
    });
    return { socket, events };
  }

  async function until(check: () => boolean, label: string) {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(check(), label).toBe(true);
  }

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().DriverTrackingState.where({ companyId }).deleteAll();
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
        DriverLocationMailModule,
        AuthModule,
        DriverIdentityModule,
        DriversModule,
        FleetModule,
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
  }, 30_000);
  beforeEach(async () => {
    await cleanup();
    admin = await company('Driver location fixture');
    foreignAdmin = await company('Foreign driver location fixture');
    me = await driver(admin, 'Driver one');
    other = await driver(admin, 'Driver two');
    foreign = await driver(foreignAdmin, 'Foreign driver');
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('sharing start needs explicit consent and an integer expectedRevision; nothing is stored otherwise', async () => {
    const invalid: unknown[] = [
      {},
      { expectedRevision: 0 },
      { consent: false, expectedRevision: 0 },
      { consent: 'true', expectedRevision: 0 },
      { consent: true },
      { consent: true, expectedRevision: -1 },
      { consent: true, expectedRevision: 1.5 },
      { consent: true, expectedRevision: '0' },
      { consent: true, expectedRevision: 0, workerId: other.workerId },
      { consent: true, expectedRevision: 0, companyId: foreignAdmin.actor.orgId },
    ];
    for (const body of invalid) {
      const response = await start(me.token, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.success).toBe(false);
    }
    expect(await state(me.workerId)).toBeNull();
  });

  it('start returns { sessionId, revision, sharing: true }; stale revision is 409 REVISION_CONFLICT, a second start 409 SHARING_ALREADY_ACTIVE', async () => {
    const session = await sharing(me);
    expect(session).toEqual({ sessionId: expect.any(String), revision: 1, sharing: true });
    const stale = await start(me.token, { consent: true, expectedRevision: 0 }).expect(409);
    expect(stale.body).toMatchObject({ success: false, code: 'REVISION_CONFLICT' });
    const again = await start(me.token, { consent: true, expectedRevision: 1 }).expect(409);
    expect(again.body).toMatchObject({ success: false, code: 'SHARING_ALREADY_ACTIVE' });
    expect((await state(me.workerId))?.sharingSessionId).toBe(session.sessionId);
  });

  it('a valid point is accepted, shown Online in GET /fleet/locations and pushed as fleet:location-updated', async () => {
    const live = await socketFor(admin);
    const outsider = await socketFor(foreignAdmin);
    try {
      const session = await sharing(me);
      await until(() => live.events.some((e) => e.name === 'fleet:driver-status-changed'), 'status event');
      const accepted = await send(me.token, point(session.sessionId, 1)).expect(200);
      expect(accepted.body).toMatchObject({ success: true, data: { accepted: true } });

      const fleet = await snapshot(admin);
      expect(fleet.freshnessSeconds).toBe(45);
      const row = fleet.drivers.find((d: { id: string }) => d.id === me.workerId);
      expect(row.tracking).toMatchObject({
        revision: 2,
        sharing: true,
        location: { latitude: 31.9, longitude: 35.2, accuracy: 8, speed: 4, heading: 90 },
      });
      const serverTime = Date.parse(fleet.serverTime);
      expect(serverTime - Date.parse(row.tracking.location.receivedAt)).toBeLessThanOrEqual(FRESHNESS_MS);
      expect(serverTime - Date.parse(row.tracking.location.capturedAt)).toBeLessThanOrEqual(FRESHNESS_MS);
      expect(Date.parse(row.tracking.location.capturedAt)).toBeGreaterThanOrEqual(Date.parse(row.tracking.sharingStartedAt));

      await until(() => live.events.some((e) => e.name === 'fleet:location-updated'), 'location event');
      const event = live.events.find((e) => e.name === 'fleet:location-updated')!;
      expect(event.data).toMatchObject({
        companyId: admin.actor.orgId,
        driverId: me.workerId,
        tracking: row.tracking,
      });
      expect(JSON.stringify(live.events)).not.toContain(session.sessionId);
      expect(JSON.stringify(fleet)).not.toContain(session.sessionId);
      // Cross-company: the other company sees neither the driver nor the events.
      expect((await snapshot(foreignAdmin)).drivers.map((d: { id: string }) => d.id)).not.toContain(me.workerId);
      expect(outsider.events.filter((e) => e.name !== 'fleet:ready')).toEqual([]);
    } finally {
      live.socket.disconnect();
      outsider.socket.disconnect();
    }
  });

  it('the snapshot reports the driver past the 45 s freshness window afterwards (fake clock)', async () => {
    const session = await sharing(me);
    await send(me.token, point(session.sessionId, 1)).expect(200);
    const received = Date.parse((await state(me.workerId))!.receivedAt!.toString());
    vi.useFakeTimers({ toFake: ['Date'], now: received + FRESHNESS_MS });
    let row = (await snapshot(admin)).drivers.find((d: { id: string }) => d.id === me.workerId);
    let fleet = await snapshot(admin);
    expect(Date.parse(fleet.serverTime) - Date.parse(row.tracking.location.receivedAt)).toBeLessThanOrEqual(FRESHNESS_MS);
    vi.setSystemTime(received + FRESHNESS_MS + 1);
    fleet = await snapshot(admin);
    row = fleet.drivers.find((d: { id: string }) => d.id === me.workerId);
    // Still sharing with the last point kept, but older than freshnessSeconds: Offline.
    expect(row.tracking.sharing).toBe(true);
    expect(row.tracking.location.latitude).toBe(31.9);
    expect(Date.parse(fleet.serverTime) - Date.parse(row.tracking.location.receivedAt)).toBeGreaterThan(fleet.freshnessSeconds * 1000);
  });

  it('a second point inside 2 s is 429 RATE_LIMITED with Retry-After; the stored point is unchanged', async () => {
    const session = await sharing(me);
    await send(me.token, point(session.sessionId, 1)).expect(200);
    const before = await state(me.workerId);
    const response = await send(me.token, point(session.sessionId, 2, { latitude: 31.9001 })).expect(429);
    expect(response.body).toMatchObject({ success: false, code: 'RATE_LIMITED' });
    expect([1, 2]).toContain(response.body.retryAfterSeconds);
    expect(response.headers['retry-after']).toBe(String(response.body.retryAfterSeconds));
    const after = await state(me.workerId);
    expect(after).toMatchObject({ sequence: 1, latitude: before!.latitude, revision: before!.revision });
    await age(me.workerId, 2_500);
    await send(me.token, point(session.sessionId, 2, { latitude: 31.9001 })).expect(200);
  });

  it('a replayed or out-of-order sequence is 409 LOCATION_OUT_OF_ORDER and does not replace the point', async () => {
    const session = await sharing(me);
    await send(me.token, point(session.sessionId, 5)).expect(200);
    await age(me.workerId, 5_000);
    for (const sequence of [5, 4, 1]) {
      const response = await send(me.token, point(session.sessionId, sequence, { latitude: 31.9002 })).expect(409);
      expect(response.body.code, `sequence ${sequence}`).toBe('LOCATION_OUT_OF_ORDER');
    }
    // A newer sequence with an older capture time (still after consent) is also out of order.
    await orm().DriverTrackingState.where({ workerId: me.workerId }).update({
      sharingStartedAt: Temporal.Instant.fromEpochMilliseconds(Date.now() - 60_000),
    });
    const older = new Date(Date.now() - 10_000).toISOString();
    expect((await send(me.token, point(session.sessionId, 6, { capturedAt: older })).expect(409)).body.code).toBe('LOCATION_OUT_OF_ORDER');
    expect(await state(me.workerId)).toMatchObject({ sequence: 5, latitude: 31.9 });
  });

  it('coordinate, accuracy, speed, heading, time and shape bounds are 400 and store nothing', async () => {
    const session = await sharing(me);
    const now = Date.now();
    const invalid: Array<Record<string, unknown>> = [
      { latitude: 90.0001 }, { latitude: -90.0001 }, { longitude: 180.0001 }, { longitude: -180.0001 },
      { latitude: '31.9' }, { latitude: null }, { longitude: Number.NaN },
      { accuracy: -1 }, { accuracy: 10_000.1 }, { speed: -0.1 }, { speed: 100.1 }, { heading: 360 }, { heading: -1 },
      { sequence: 0 }, { sequence: 1.5 }, { sequence: '1' },
      { capturedAt: new Date(now - 121_000).toISOString() },
      { capturedAt: new Date(now + 31_000).toISOString() },
      { capturedAt: new Date(now).toISOString().replace('Z', '+00:00') },
      { capturedAt: 'yesterday' },
      { sessionId: 'not-a-uuid' },
      { workerId: other.workerId }, { companyId: foreignAdmin.actor.orgId },
    ];
    for (const fields of invalid) {
      const response = await send(me.token, point(session.sessionId, 1, fields));
      expect(response.status, JSON.stringify(fields)).toBe(400);
    }
    // Edges are accepted.
    await send(me.token, point(session.sessionId, 1, { latitude: 31.9, accuracy: 0, speed: 0, heading: 359.9 })).expect(200);
    expect(await state(me.workerId)).toMatchObject({ sequence: 1, revision: 2 });
  });

  it('stop returns { revision, sharing: false } and keeps the last point; points for a stopped or unknown session are 400 SHARING_NOT_ACTIVE', async () => {
    const live = await socketFor(admin);
    try {
      const session = await sharing(me);
      await send(me.token, point(session.sessionId, 1)).expect(200);
      expect((await stop(me.token, randomUUID()).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
      await stop(me.token, 'not-a-uuid').expect(400);
      const stopped = await stop(me.token, session.sessionId).expect(200);
      expect(stopped.body.data).toEqual({ revision: 3, sharing: false });
      await until(() => live.events.filter((e) => e.name === 'fleet:driver-status-changed').length === 2, 'stop event');
      const row = (await snapshot(admin)).drivers.find((d: { id: string }) => d.id === me.workerId);
      expect(row.tracking).toMatchObject({ sharing: false, location: { latitude: 31.9 } });
      await age(me.workerId, 5_000);
      const late = await send(me.token, point(session.sessionId, 2)).expect(400);
      expect(late.body.code).toBe('SHARING_NOT_ACTIVE');
      // Stop is repeatable for the current session; a new start needs the new revision.
      expect((await stop(me.token, session.sessionId).expect(200)).body.data).toEqual({ revision: 3, sharing: false });
      const next = await start(me.token, { consent: true, expectedRevision: 3 }).expect(200);
      expect(next.body.data.sessionId).not.toBe(session.sessionId);
      expect((await stop(me.token, session.sessionId).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
    } finally {
      live.socket.disconnect();
    }
  });

  it('cross-company and other drivers: a foreign or colleague session id is rejected and their state is untouched', async () => {
    const mine = await sharing(me);
    const theirs = await sharing(foreign);
    const colleague = await sharing(other);
    for (const sessionId of [theirs.sessionId, colleague.sessionId]) {
      expect((await send(me.token, point(sessionId, 1)).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
      expect((await stop(me.token, sessionId).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
    }
    expect(await state(foreign.workerId)).toMatchObject({ sharing: true, sequence: 0, latitude: null });
    expect(await state(other.workerId)).toMatchObject({ sharing: true, sequence: 0, latitude: null });
    await send(me.token, point(mine.sessionId, 1)).expect(200);
    expect((await state(foreign.workerId))?.latitude).toBeNull();
  });

  it('OD-118: suspended drivers cannot start sharing or send points (403 DRIVER_SUSPENDED) but can stop', async () => {
    const session = await sharing(other);
    await drivers.setSuspended(admin.actor, me.workerId, true, 'Fixture suspension');
    await drivers.setSuspended(admin.actor, other.workerId, true, 'Fixture suspension');
    expect((await start(me.token, { consent: true, expectedRevision: 0 }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
    expect(await state(me.workerId)).toBeNull();
    expect((await send(other.token, point(session.sessionId, 1)).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
    expect((await state(other.workerId))?.latitude).toBeNull();
    expect((await stop(other.token, session.sessionId).expect(200)).body.data).toEqual({ revision: 2, sharing: false });
    await drivers.setSuspended(admin.actor, me.workerId, false);
    await start(me.token, { consent: true, expectedRevision: 0 }).expect(200);
  });

  it('OD-118: offboarded drivers get 403 DRIVER_OFFBOARDED on every location call; revoked access is 401', async () => {
    const session = await sharing(me);
    const otherSession = await sharing(other);
    await identity.offboard(admin.actor, me.workerId, false);
    expect((await start(me.token, { consent: true, expectedRevision: 1 }).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    expect((await send(me.token, point(session.sessionId, 1)).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    expect((await stop(me.token, session.sessionId).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    await identity.revokeAccess(admin.actor, other.workerId);
    await start(other.token, { consent: true, expectedRevision: 1 }).expect(401);
    await send(other.token, point(otherSession.sessionId, 1)).expect(401);
    await stop(other.token, otherSession.sessionId).expect(401);
    expect((await state(me.workerId))?.latitude).toBeNull();
    expect((await state(other.workerId))?.latitude).toBeNull();
  });

  it('staff tokens get 403 DRIVER_REQUIRED on /driver/location*; driver tokens get 403 DRIVER_ENDPOINT_ONLY on /fleet*; OD-38 keeps other staff roles out', async () => {
    const session = await sharing(me);
    for (const response of [
      await start(admin.token, { consent: true, expectedRevision: 0 }),
      await send(admin.token, point(session.sessionId, 1)),
      await stop(admin.token, session.sessionId),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('DRIVER_REQUIRED');
    }
    expect(await state(me.workerId)).toMatchObject({ sharing: true, sequence: 0 });
    const fleetLocations = await api().get('/fleet/locations').auth(me.token, { type: 'bearer' }).expect(403);
    expect(fleetLocations.body.code).toBe('DRIVER_ENDPOINT_ONLY');
    const ticket = await api()
      .post('/fleet/socket-ticket')
      .auth(me.token, { type: 'bearer' })
      .set('X-Fleetora-Company-Context', admin.actor.orgId)
      .expect(403);
    expect(ticket.body.code).toBe('DRIVER_ENDPOINT_ONLY');
    for (const role of ['OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'] as const) {
      const user = await prisma.User.create({
        companyId: admin.actor.orgId, fullName: `Fixture ${role}`, role,
        password: randomUUID(), isActive: true, isEmailVerified: true,
      });
      const token = await new TokenService(jwt, config).generateAccessToken({
        sub: user.id, orgId: admin.actor.orgId, email: '', role,
      });
      await api().get('/fleet/locations').auth(token, { type: 'bearer' }).expect(403);
      await api().post('/fleet/socket-ticket').auth(token, { type: 'bearer' })
        .set('X-Fleetora-Company-Context', admin.actor.orgId).expect(403);
    }
    await api().post('/driver/location').send(point(session.sessionId, 1)).expect(401);
  });

  it('OD-121: only the latest point is kept (no location history rows)', async () => {
    const session = await sharing(me);
    for (let sequence = 1; sequence <= 3; sequence++) {
      await send(me.token, point(session.sessionId, sequence, { latitude: 31.9 + sequence / 10_000 })).expect(200);
      await age(me.workerId, 3_000);
    }
    expect(await orm().DriverTrackingState.where({ workerId: me.workerId }).all()).toHaveLength(1);
    const latest = await state(me.workerId);
    expect(latest?.sequence).toBe(3);
    expect(latest?.latitude).toBeCloseTo(31.9003, 7);
    expect(await orm().LocationEvent.where({ workerId: me.workerId }).all()).toEqual([]);
  });

  it('one accepted point costs a fixed number of queries', async () => {
    const session = await sharing(me);
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const count = async (sequence: number) => {
      spy.mockClear();
      await send(me.token, point(session.sessionId, sequence)).expect(200);
      return spy.mock.calls.length;
    };
    try {
      const first = await count(1);
      await age(me.workerId, 3_000);
      const second = await count(2);
      expect(second).toBe(first);
      expect(first).toBe(QUERIES_PER_POINT);
    } finally {
      spy.mockRestore();
    }
  });
  const readState = (bearer: string) =>
    api().get('/driver/location/sharing').auth(bearer, { type: 'bearer' });

  /** Re-invites a revoked driver and signs in again (a new session for the same Worker). */
  async function reinstate(owner: Owner, signed: Signed, phone: string): Promise<Signed> {
    const issued = await identity.issue(owner.actor, signed.workerId);
    const token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!;
    await identity.accept({ token, password });
    const session = await login.signin(phone, password);
    return { ...signed, token: session.accessToken };
  }

  it('OD-138: GET /driver/location/sharing returns the current state: none, active, after stop, after a replaced session', async () => {
    expect((await readState(me.token).expect(200)).body.data).toEqual({ sharing: false, revision: 0 });
    const first = await sharing(me);
    const active = (await readState(me.token).expect(200)).body.data;
    expect(active).toEqual({ sharing: true, sessionId: first.sessionId, revision: 1, startedAt: expect.any(String) });
    expect(Number.isFinite(Date.parse(active.startedAt))).toBe(true);
    await send(me.token, point(first.sessionId, 1)).expect(200);
    expect((await readState(me.token).expect(200)).body.data).toMatchObject({ sharing: true, sessionId: first.sessionId, revision: 2 });
    // A client that lost everything can stop with the read session id.
    await stop(me.token, active.sessionId).expect(200);
    const stopped = (await readState(me.token).expect(200)).body.data;
    expect(stopped).toEqual({ sharing: false, revision: 3 });
    const second = await start(me.token, { consent: true, expectedRevision: stopped.revision }).expect(200);
    expect((await readState(me.token).expect(200)).body.data).toMatchObject({
      sharing: true, sessionId: second.body.data.sessionId, revision: 4,
    });
    expect(second.body.data.sessionId).not.toBe(first.sessionId);
    expect((await send(me.token, point(first.sessionId, 2)).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
    expect((await readState(me.token)).headers['cache-control']).toBe('private, no-store');
  });

  it('OD-138: the state read is per driver and company; staff 403 DRIVER_REQUIRED, offboarded 403, suspended can read', async () => {
    const mine = await sharing(me);
    const theirs = await sharing(foreign);
    expect((await readState(foreign.token).expect(200)).body.data.sessionId).toBe(theirs.sessionId);
    expect((await readState(other.token).expect(200)).body.data).toEqual({ sharing: false, revision: 0 });
    expect((await readState(me.token).expect(200)).body.data.sessionId).toBe(mine.sessionId);
    expect((await readState(admin.token).expect(403)).body.code).toBe('DRIVER_REQUIRED');
    await api().get('/driver/location/sharing').expect(401);
    await drivers.setSuspended(admin.actor, me.workerId, true, 'Fixture suspension');
    expect((await readState(me.token).expect(200)).body.data).toEqual({ sharing: false, revision: 2 });
    await identity.offboard(admin.actor, other.workerId, false);
    expect((await readState(other.token).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    await identity.revokeAccess(foreignAdmin.actor, foreign.workerId);
    await readState(foreign.token).expect(401);
  });

  for (const action of ['suspend', 'offboard', 'revoke'] as const)
    it(`OD-139: ${action} ends the active session, clears the live point (snapshot + socket) and needs new consent`, async () => {
      const live = await socketFor(admin);
      try {
        const session = await sharing(me);
        await send(me.token, point(session.sessionId, 1)).expect(200);
        await until(() => live.events.some((e) => e.name === 'fleet:location-updated'), 'location event');
        live.events.length = 0;
        const before = await state(me.workerId);
        if (action === 'suspend') await drivers.setSuspended(admin.actor, me.workerId, true, 'Fixture suspension');
        if (action === 'offboard') await identity.offboard(admin.actor, me.workerId, false);
        if (action === 'revoke') await identity.revokeAccess(admin.actor, me.workerId);
        const after = await state(me.workerId);
        expect(after).toMatchObject({
          sharing: false, sharingSessionId: session.sessionId, revision: before!.revision + 1,
          latitude: null, longitude: null, capturedAt: null, receivedAt: null, accuracy: null, speed: null, heading: null,
        });
        const row = (await snapshot(admin)).drivers.find((d: { id: string }) => d.id === me.workerId);
        expect(row.tracking).toMatchObject({ sharing: false, location: null, revision: after!.revision });
        await until(() => live.events.some((e) => e.name === 'fleet:driver-status-changed'), 'status event');
        const event = live.events.find((e) => e.name === 'fleet:driver-status-changed')!;
        expect(event.data).toMatchObject({ companyId: admin.actor.orgId, driverId: me.workerId, tracking: row.tracking });
        expect(JSON.stringify(live.events)).not.toContain(session.sessionId);

        // Reinstated (offboarding has no reinstatement): the old session stays dead,
        // sharing needs explicit consent again with the current revision.
        if (action === 'offboard') return;
        let signed = me;
        if (action === 'suspend') await drivers.setSuspended(admin.actor, me.workerId, false);
        if (action === 'revoke') {
          await readState(me.token).expect(401);
          const worker = await orm().Worker.where({ id: me.workerId }).first();
          signed = await reinstate(admin, me, worker!.phone);
        }
        expect((await send(signed.token, point(session.sessionId, 2)).expect(400)).body.code).toBe('SHARING_NOT_ACTIVE');
        const current = (await readState(signed.token).expect(200)).body.data;
        expect(current).toEqual({ sharing: false, revision: after!.revision });
        await start(signed.token, { expectedRevision: current.revision }).expect(400);
        const next = (await start(signed.token, { consent: true, expectedRevision: current.revision }).expect(200)).body.data;
        expect(next.sessionId).not.toBe(session.sessionId);
        await send(signed.token, point(next.sessionId, 1)).expect(200);
      } finally {
        live.socket.disconnect();
      }
    });

  it('OD-139: ending is a no-op when the driver never shared; reactivation does not restart sharing', async () => {
    await drivers.setSuspended(admin.actor, me.workerId, true, 'Fixture suspension');
    expect(await state(me.workerId)).toBeNull();
    const session = await sharing(other);
    await stop(other.token, session.sessionId).expect(200);
    await drivers.setSuspended(admin.actor, other.workerId, true, 'Fixture suspension');
    // Already stopped with no point: nothing visible, nothing written.
    expect(await state(other.workerId)).toMatchObject({ sharing: false, revision: 2 });
    await drivers.setSuspended(admin.actor, other.workerId, false);
    expect(await state(other.workerId)).toMatchObject({ sharing: false, revision: 2 });
    // Stopped but the last point still shown: suspension clears it.
    const again = (await start(other.token, { consent: true, expectedRevision: 2 }).expect(200)).body.data;
    await send(other.token, point(again.sessionId, 1)).expect(200);
    await stop(other.token, again.sessionId).expect(200);
    await drivers.setSuspended(admin.actor, other.workerId, true, 'Fixture suspension');
    expect(await state(other.workerId)).toMatchObject({ sharing: false, revision: 6, latitude: null });
  });

  it('OD-140: a suspended driver may still stop sharing with its session id', async () => {
    const session = await sharing(me);
    await drivers.setSuspended(admin.actor, me.workerId, true, 'Fixture suspension');
    const stopped = await stop(me.token, session.sessionId).expect(200);
    expect(stopped.body.data).toEqual({ revision: 2, sharing: false });
    expect((await start(me.token, { consent: true, expectedRevision: 2 }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
  });

  it('OD-139 concurrency: a point racing a suspension never survives it', async () => {
    for (let round = 0; round < 5; round++) {
      await drivers.setSuspended(admin.actor, me.workerId, false);
      const current = (await readState(me.token).expect(200)).body.data;
      const session = (await start(me.token, { consent: true, expectedRevision: current.revision }).expect(200)).body.data;
      const [pointResponse] = await Promise.all([
        send(me.token, point(session.sessionId, 1)),
        drivers.setSuspended(admin.actor, me.workerId, true, `Race ${round}`),
      ]);
      expect([200, 403], `round ${round}`).toContain(pointResponse.status);
      if (pointResponse.status === 403) expect(pointResponse.body.code).toBe('DRIVER_SUSPENDED');
      expect(await state(me.workerId), `round ${round}`).toMatchObject({ sharing: false, latitude: null, receivedAt: null });
      const row = (await snapshot(admin)).drivers.find((d: { id: string }) => d.id === me.workerId);
      expect(row.tracking.location).toBeNull();
    }
  });

  it('OD-138: one state read costs a fixed number of queries', async () => {
    await sharing(me);
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    const count = async () => {
      spy.mockClear();
      await readState(me.token).expect(200);
      return spy.mock.calls.length;
    };
    try {
      const first = await count();
      expect(await count()).toBe(first);
      expect(first).toBe(QUERIES_PER_STATE_READ);
    } finally {
      spy.mockRestore();
    }
  });
});
