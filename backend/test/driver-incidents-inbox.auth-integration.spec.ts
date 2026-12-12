import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Global, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { ParcelsModule } from '../src/modules/parcels/parcels.module.js';
import { MerchantPortalModule } from '../src/modules/merchant-portal/merchant-portal.module.js';
import { MerchantPickupsService } from '../src/modules/merchant-portal/merchant-pickups.service.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { IncidentsModule } from '../src/modules/incidents/incidents.module.js';
import { IncidentsService } from '../src/modules/incidents/incidents.service.js';
import { IncidentRateLimiter } from '../src/modules/incidents/incident-rate-limiter.js';
import { DriverInboxModule } from '../src/modules/driver-inbox/driver-inbox.module.js';
import { DriverInboxService } from '../src/modules/driver-inbox/driver-inbox.service.js';
import { StoredFilesService } from '../src/modules/files/stored-files.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { generateTrackingNumber } from '../src/common/tracking-number.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { ParcelRow } from '../src/modules/parcels/parcel-store.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

const mail = {
  sendDriverResetCode: vi.fn(async () => undefined),
  sendDriverEmailVerification: vi.fn(async () => undefined),
};
class IncidentsMailModule {}
Global()(IncidentsMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(IncidentsMailModule);

type StaffRole = 'COMPANY_ADMIN' | 'OPERATIONS' | 'WAREHOUSE' | 'ACCOUNTANT';
const RECIPIENT = { name: 'Fictional Recipient Person', phone: '+970599123456', destination: 'Fictional street 7, Nablus' };

describe('OD-245..OD-248 incident reports and the driver inbox on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const storageDir = mkdtempSync(path.join(tmpdir(), 'fleetora-incidents-'));
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'incidents-inbox-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'incidents-inbox-refresh-secret-0123456789abcdef',
    POD_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    DRIVER_POD_STORAGE_DIR: storageDir,
  });
  const jwt = new JwtService();
  const tokens = new TokenService(jwt, config);
  let prisma: PrismaService;
  let app: INestApplication;
  let identity: DriverIdentityService;
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  let adminToken: string, foreignToken: string;
  let phoneSerial = 0;
  let keySerial = 0;
  let photo: Buffer;
  const orm = () => prisma.db.orm.public;
  const api = () => request(app.getHttpServer());
  const ctx = (bearer: string) => jwt.decode<{ orgId: string }>(bearer).orgId;
  const staff = (method: 'get' | 'post', url: string, bearer: string) =>
    api()[method](url).auth(bearer, { type: 'bearer' }).set('x-fleetora-company-context', ctx(bearer));
  const as = (method: 'get' | 'post', url: string, bearer: string) => api()[method](url).auth(bearer, { type: 'bearer' });
  const key = () => `incident-key-${String(++keySerial).padStart(8, '0')}`;
  const nextPhone = () => `05997${String(++phoneSerial).padStart(5, '0')}`;
  const jpeg = (w = 1200, h = 800, exif = false) => {
    const image = sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 60, b: 30 } } }).jpeg({ quality: 80 });
    return (exif ? image.withMetadata({ exif: { IFD0: { Make: 'FixtureCam' } } }) : image).toBuffer();
  };
  const storedFiles = () =>
    existsSync(storageDir) ? readdirSync(storageDir, { recursive: true }).map(String).filter((n) => n.endsWith('.bin')) : [];

  /** The multipart report request; fields as strings, photos as JPEG parts. */
  function report(
    bearer: string,
    fields: Record<string, string | undefined> = {},
    photos: Array<{ bytes: Buffer; type?: string }> = [],
    idempotencyKey: string | null = key(),
  ) {
    let call = as('post', '/driver/incidents', bearer);
    if (idempotencyKey) call = call.set('Idempotency-Key', idempotencyKey);
    const all = { type: 'VEHICLE_BREAKDOWN', description: 'The van would not start this morning.', ...fields };
    for (const [name, value] of Object.entries(all)) if (value !== undefined) call = call.field(name, value);
    for (const [index, p] of photos.entries())
      call = call.attach('photos', p.bytes, { filename: `photo-${index}.jpg`, contentType: p.type ?? 'image/jpeg' });
    return call;
  }

  async function company(name: string): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name });
    companies.push(row.id);
    const user = await prisma.User.create({ companyId: row.id, fullName: `${name} administrator`, email: `${randomUUID()}@example.invalid`, role: 'COMPANY_ADMIN', password: randomUUID(), isActive: true, isEmailVerified: true });
    return { sub: user.id, orgId: row.id, email: user.email ?? '', role: 'COMPANY_ADMIN' };
  }
  async function staffToken(owner: TokenPayload, role: StaffRole) {
    if (role === 'COMPANY_ADMIN') return tokens.generateAccessToken(owner);
    const user = await prisma.User.create({ companyId: owner.orgId, fullName: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`, role, password: randomUUID(), isActive: true, isEmailVerified: true });
    return tokens.generateAccessToken({ sub: user.id, orgId: owner.orgId, email: user.email ?? '', role });
  }
  async function appDriver(owner: TokenPayload) {
    const phone = nextPhone();
    const worker = await prisma.Worker.create({ companyId: owner.orgId, fullName: 'App Driver', phone, status: 'OFFLINE' });
    const issued = await identity.issue(owner, worker.id);
    await identity.accept({ token: new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!, password });
    const signin = await api().post('/driver/auth/signin').send({ phone, password }).expect(200);
    return { workerId: worker.id, phone, token: signin.body.data.accessToken as string };
  }
  async function shipment(owner: TokenPayload, workerId: string | null, status: ParcelRow['status'] = 'AT_WAREHOUSE', extra: Record<string, unknown> = {}) {
    return prisma.Shipment.create({
      companyId: owner.orgId, requestedBy: owner.sub, workerId, status, custody: 'WAREHOUSE',
      trackingNumber: generateTrackingNumber(), recipientName: RECIPIENT.name, recipientPhone: RECIPIENT.phone, destination: RECIPIENT.destination, currency: 'ILS', codMinor: 0n,
      ...extra,
    });
  }
  const inbox = (workerId: string) => orm().DriverNotification.where({ workerId }).orderBy([(n) => n.createdAt.asc()]).all();

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().DriverNotification.where({ companyId }).deleteAll();
      await orm().IncidentNote.where({ companyId }).deleteAll();
      await orm().IncidentEvent.where({ companyId }).deleteAll();
      await orm().IncidentPhoto.where({ companyId }).deleteAll();
      await orm().IncidentReport.where({ companyId }).deleteAll();
      await orm().DriverPasswordReset.where({ companyId }).deleteAll();
      await orm().StoredFile.where({ companyId }).deleteAll();
      await orm().PickupParcel.where({ companyId }).deleteAll();
      await orm().PickupRequest.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length) await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().ParcelReturn.where({ companyId }).deleteAll();
      await orm().ShipmentCustodyHold.where({ companyId }).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
      await orm().MerchantAccessEvent.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().Warehouse.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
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
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, IncidentsMailModule, AuthModule, CompaniesModule,
        DriverIdentityModule, DriversModule, ParcelsModule, MerchantPortalModule, IncidentsModule, DriverInboxModule,
      ],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    identity = app.get(DriverIdentityService);
    photo = await jpeg();
  });
  beforeEach(async () => {
    await cleanup();
    rmSync(storageDir, { recursive: true, force: true });
    admin = await company('Incident fixture');
    foreignAdmin = await company('Foreign incident fixture');
    adminToken = await staffToken(admin, 'COMPANY_ADMIN');
    foreignToken = await staffToken(foreignAdmin, 'COMPANY_ADMIN');
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) { await cleanup(); await prisma.db.close(); }
    rmSync(storageDir, { recursive: true, force: true });
  });

  describe('driver reports (OD-245)', () => {
    it('creates a report with photos: per-company reference, history, encrypted photos without metadata', async () => {
      const d = await appDriver(admin);
      const at = new Date(Date.now() - 3_600_000).toISOString();
      const first = await report(d.token, { type: 'ACCIDENT', description: '  A car hit the van at a junction.  ', occurredAt: at, injuries: 'false', latitude: '32.2211', longitude: '35.2544' }, [{ bytes: await jpeg(1200, 800, true) }, { bytes: photo }]).expect(201);
      const body = first.body.data;
      expect(body).toMatchObject({ reference: 1, type: 'ACCIDENT', description: 'A car hit the van at a junction.', status: 'NEW', injuries: false, photoCount: 2, parcel: null });
      expect(new Date(body.occurredAt).toISOString()).toBe(at);
      expect(body.statusHistory).toEqual([{ from: null, to: 'NEW', at: expect.any(String) }]);
      expect(body).not.toHaveProperty('notes');
      expect(body).not.toHaveProperty('handler');
      const second = await report(d.token).expect(201);
      expect(second.body.data.reference).toBe(2);
      // Another company counts from 1.
      const f = await appDriver(foreignAdmin);
      expect((await report(f.token).expect(201)).body.data.reference).toBe(1);
      // Stored encrypted under random names: no JPEG bytes on disk.
      const files = storedFiles();
      expect(files).toHaveLength(2);
      for (const file of files) {
        const bytes = readFileSync(path.join(storageDir, file));
        expect(bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
        expect(path.basename(file)).toMatch(/^[0-9a-f-]{36}\.bin$/);
      }
      const row = await orm().IncidentReport.where({ id: body.id }).first();
      expect(row).toMatchObject({ latitude: 32.2211, longitude: 35.2544, workerId: d.workerId });
      // The staff stream returns a re-encoded JPEG without EXIF.
      const detail = await staff('get', `/incidents/${body.id}`, adminToken).expect(200);
      const stream = await staff('get', `/incidents/${body.id}/photos/${detail.body.data.photos[0].id}`, adminToken).buffer(true).expect(200);
      expect((await sharp(stream.body as Buffer).metadata()).exif).toBeUndefined();
    });

    it('refuses invalid fields and photos; nothing is stored after a refusal', async () => {
      const d = await appDriver(admin);
      const code = async (call: request.Test, status: number) => (await call.expect(status)).body.code as string;
      expect(await code(report(d.token, {}, [], null), 400)).toBe('INCIDENT_KEY_REQUIRED');
      expect(await code(report(d.token, { description: 'too short' }), 400)).toBe('INCIDENT_DESCRIPTION_LENGTH');
      expect(await code(report(d.token, { description: 'x'.repeat(1001) }), 400)).toBe('INCIDENT_DESCRIPTION_LENGTH');
      expect(await code(report(d.token, { occurredAt: new Date(Date.now() + 3_600_000).toISOString() }), 400)).toBe('INCIDENT_TIME_FUTURE');
      expect(await code(report(d.token, { occurredAt: new Date(Date.now() - 31 * 86_400_000).toISOString() }), 400)).toBe('INCIDENT_TIME_TOO_OLD');
      expect(await code(report(d.token, { type: 'OTHER', injuries: 'true' }), 400)).toBe('INCIDENT_INJURIES_NOT_ALLOWED');
      expect(await code(report(d.token, { latitude: '95', longitude: '35' }), 400)).toBe('INCIDENT_LOCATION_INVALID');
      expect(await code(report(d.token, { latitude: '32' }), 400)).toBe('INCIDENT_LOCATION_INVALID');
      await report(d.token, { type: 'EARTHQUAKE' }).expect(400);
      expect(await code(report(d.token, {}, [{ bytes: photo, type: 'image/png' }]), 415)).toBe('FILE_TYPE');
      const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
      expect(await code(report(d.token, {}, [{ bytes: png }]), 415)).toBe('FILE_TYPE');
      expect(await code(report(d.token, {}, [{ bytes: photo.subarray(0, photo.length - 200) }]), 400)).toBe('FILE_INVALID_IMAGE');
      expect(await code(report(d.token, {}, [{ bytes: Buffer.concat([photo, randomBytes(1_600_000)]) }]), 413)).toBe('FILE_TOO_LARGE');
      expect(await code(report(d.token, {}, Array.from({ length: 6 }, () => ({ bytes: photo }))), 400)).toBe('INCIDENT_TOO_MANY_PHOTOS');
      // A valid first photo is removed again when a later one is refused.
      await report(d.token, {}, [{ bytes: photo }, { bytes: png }]).expect(415);
      expect(storedFiles()).toEqual([]);
      expect(await orm().IncidentReport.where({ companyId: admin.orgId }).all()).toEqual([]);
      expect(await orm().StoredFile.where({ companyId: admin.orgId }).where((f) => f.deletedAt.isNull()).all()).toEqual([]);
    });

    it('replays the same Idempotency-Key with the same report; another body is 409', async () => {
      const d = await appDriver(admin);
      const k = key();
      const a = await report(d.token, {}, [{ bytes: photo }], k).expect(201);
      const b = await report(d.token, {}, [{ bytes: photo }], k).expect(201);
      expect(b.body.data.id).toBe(a.body.data.id);
      expect((await report(d.token, { description: 'A different description here.' }, [], k).expect(409)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await orm().IncidentReport.where({ companyId: admin.orgId }).all()).toHaveLength(1);
      expect(storedFiles()).toHaveLength(1);
    });

    it('own data only: another driver or company sees the same 404 and nothing in lists', async () => {
      const a = await appDriver(admin);
      const b = await appDriver(admin);
      const f = await appDriver(foreignAdmin);
      const id = (await report(a.token).expect(201)).body.data.id as string;
      const { timestamp: _t, ...missing } = (await as('get', `/driver/incidents/${randomUUID()}`, b.token).expect(404)).body;
      for (const token of [b.token, f.token]) {
        const { timestamp: _o, ...other } = (await as('get', `/driver/incidents/${id}`, token).expect(404)).body;
        expect(other).toEqual(missing);
        expect((await as('get', '/driver/incidents', token).expect(200)).body.data.items).toEqual([]);
      }
      expect((await as('get', '/driver/incidents', a.token).expect(200)).body.data.items.map((r: { id: string }) => r.id)).toEqual([id]);
      await staff('get', `/incidents/${id}`, foreignToken).expect(404);
    });

    it('links only a parcel the driver holds or held; others look missing', async () => {
      const a = await appDriver(admin);
      const b = await appDriver(admin);
      const held = await shipment(admin, a.workerId, 'ASSIGNED');
      await staff('post', `/parcels/${held.id}/assignment`, adminToken).send({ revision: held.revision, workerId: b.workerId }).expect(201);
      const current = await shipment(admin, a.workerId, 'ASSIGNED');
      const foreign = await shipment(foreignAdmin, null, 'AT_WAREHOUSE');
      const others = await shipment(admin, b.workerId, 'ASSIGNED');
      const linked = await report(a.token, { type: 'PARCEL_DAMAGE_OR_LOSS', parcelId: current.id }).expect(201);
      expect(linked.body.data.parcel).toEqual({ trackingNumber: current.trackingNumber });
      await report(a.token, { type: 'PARCEL_DAMAGE_OR_LOSS', parcelId: held.id }).expect(201);
      for (const parcelId of [others.id, foreign.id, randomUUID()])
        expect((await report(a.token, { parcelId }).expect(404)).body.code).toBe('PARCEL_NOT_FOUND');
    });

    it('OD-246: a suspended driver may report and read; an offboarded driver may not', async () => {
      const d = await appDriver(admin);
      await orm().Worker.where({ id: d.workerId }).update({ status: 'SUSPENDED' });
      const id = (await report(d.token, { type: 'SAFETY_INCIDENT' }).expect(201)).body.data.id;
      await as('get', `/driver/incidents/${id}`, d.token).expect(200);
      await as('get', '/driver/notifications', d.token).expect(200);
      await orm().Worker.where({ id: d.workerId }).update({ offboardedAt: Temporal.Now.instant() });
      expect((await report(d.token).expect(403)).body.code).toBe('DRIVER_OFFBOARDED');
    });

    it('pages own reports newest first, 25 at a time', async () => {
      const d = await appDriver(admin);
      for (let i = 1; i <= 26; i++)
        await orm().IncidentReport.create({
          companyId: admin.orgId, workerId: d.workerId, reporterId: jwt.decode<{ sub: string }>(d.token).sub, reference: i,
          type: 'OTHER', description: `Fixture report number ${i}`, occurredAt: Temporal.Instant.fromEpochMilliseconds(Date.now() - i * 60_000),
          idempotencyKey: `fixture-key-${String(i).padStart(10, '0')}`, payloadHash: 'h',
          createdAt: Temporal.Instant.fromEpochMilliseconds(Date.now() - (26 - i) * 1000),
        });
      const first = (await as('get', '/driver/incidents', d.token).expect(200)).body.data;
      expect(first.items).toHaveLength(25);
      expect(first.items[0].reference).toBe(26);
      const second = (await as('get', `/driver/incidents?cursor=${first.nextCursor}`, d.token).expect(200)).body.data;
      expect(second.items.map((r: { reference: number }) => r.reference)).toEqual([1]);
      expect(second.nextCursor).toBeNull();
      expect((await as('get', '/driver/incidents?cursor=garbage', d.token).expect(400)).body.code).toBe('CURSOR_INVALID');
    });

    it('rate limits report creation per driver', async () => {
      const d = await appDriver(admin);
      for (let i = 0; i < IncidentRateLimiter.MAX; i++) await report(d.token).expect(201);
      const limited = await report(d.token).expect(429);
      expect(limited.body.code).toBe('RATE_LIMITED');
      // Another driver is not affected.
      await report((await appDriver(admin)).token).expect(201);
    });
  });

  describe('staff review (OD-245)', () => {
    it('role matrix: OPERATIONS may review; ACCOUNTANT, WAREHOUSE and drivers get 403; another company 404', async () => {
      const d = await appDriver(admin);
      const id = (await report(d.token, {}, [{ bytes: photo }]).expect(201)).body.data.id as string;
      const photoId = (await orm().IncidentPhoto.where({ reportId: id }).first())!.id;
      const ops = await staffToken(admin, 'OPERATIONS');
      const calls = (token: string) => [
        staff('get', '/incidents', token),
        staff('get', '/incidents/counts', token),
        staff('get', `/incidents/${id}`, token),
        staff('get', `/incidents/${id}/photos/${photoId}`, token),
        staff('post', `/incidents/${id}/notes`, token).send({ body: 'Checked the dashcam.' }),
        staff('post', `/incidents/${id}/status`, token).send({ status: 'UNDER_REVIEW', revision: 1 }),
      ];
      for (const call of calls(ops)) expect([200, 201]).toContain((await call).status);
      for (const role of ['ACCOUNTANT', 'WAREHOUSE'] as const)
        for (const call of calls(await staffToken(admin, role))) expect((await call).status).toBe(403);
      for (const call of calls(d.token)) expect((await call).status).toBe(403);
      await staff('get', `/incidents/${id}`, foreignToken).expect(404);
      await staff('get', `/incidents/${id}/photos/${photoId}`, foreignToken).expect(404);
      await staff('post', `/incidents/${id}/status`, foreignToken).send({ status: 'UNDER_REVIEW', revision: 1 }).expect(404);
    });

    it('photo views are audited with ids only and never cached', async () => {
      const d = await appDriver(admin);
      const id = (await report(d.token, {}, [{ bytes: photo }]).expect(201)).body.data.id as string;
      const photoId = (await staff('get', `/incidents/${id}`, adminToken).expect(200)).body.data.photos[0].id as string;
      const shown = await staff('get', `/incidents/${id}/photos/${photoId}`, adminToken).expect(200);
      expect(shown.headers['cache-control']).toBe('private, no-store');
      expect(shown.headers['content-type']).toBe('image/jpeg');
      const events = await orm().DriverAccessEvent.where({ companyId: admin.orgId, action: 'INCIDENT_PHOTO_VIEWED' }).all();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ workerId: d.workerId, actorId: admin.sub, details: { reportId: id, photoId } });
    });

    it('status changes follow the rules with revisions; history and notes; notes and handler never reach the driver', async () => {
      const d = await appDriver(admin);
      const id = (await report(d.token).expect(201)).body.data.id as string;
      const move = (status: string, revision: number, note?: string) =>
        staff('post', `/incidents/${id}/status`, adminToken).send({ status, revision, ...(note ? { note } : {}) });
      expect((await move('RESOLVED', 1).expect(409)).body.code).toBe('INVALID_TRANSITION');
      const review = (await move('UNDER_REVIEW', 1).expect(200)).body.data;
      expect(review).toMatchObject({ status: 'UNDER_REVIEW', revision: 2, handler: { id: admin.sub } });
      await move('RESOLVED', 1).expect(409);
      await move('RESOLVED', 2).expect(200);
      expect((await move('UNDER_REVIEW', 3).expect(400)).body.code).toBe('INCIDENT_NOTE_REQUIRED');
      const reopened = (await move('UNDER_REVIEW', 3, 'The driver sent new facts.').expect(200)).body.data;
      expect(reopened.history.map((h: { from: string | null; to: string | null }) => `${h.from}>${h.to}`)).toEqual([
        'null>NEW', 'NEW>UNDER_REVIEW', 'UNDER_REVIEW>RESOLVED', 'RESOLVED>UNDER_REVIEW',
      ]);
      await staff('post', `/incidents/${id}/notes`, adminToken).send({ body: '' }).expect(400);
      await staff('post', `/incidents/${id}/notes`, adminToken).send({ body: 'x'.repeat(1001) }).expect(400);
      const noted = (await staff('post', `/incidents/${id}/notes`, adminToken).send({ body: 'Internal: call the garage.' }).expect(201)).body.data;
      expect(noted.notes.map((n: { body: string }) => n.body)).toEqual(['The driver sent new facts.', 'Internal: call the garage.']);
      const mine = (await as('get', `/driver/incidents/${id}`, d.token).expect(200)).body.data;
      expect(mine.status).toBe('UNDER_REVIEW');
      expect(mine.statusHistory.map((h: { to: string }) => h.to)).toEqual(['NEW', 'UNDER_REVIEW', 'RESOLVED', 'UNDER_REVIEW']);
      const text = JSON.stringify(mine);
      expect(text).not.toContain('Internal: call the garage.');
      expect(text).not.toContain('new facts');
      expect(text).not.toContain(admin.sub);
      expect(mine).not.toHaveProperty('handler');
    });

    it('filters and counts per status', async () => {
      const a = await appDriver(admin);
      const b = await appDriver(admin);
      const parcel = await shipment(admin, a.workerId, 'ASSIGNED');
      const accident = (await report(a.token, { type: 'ACCIDENT', injuries: 'true', parcelId: parcel.id }).expect(201)).body.data.id;
      const old = (await report(b.token, { occurredAt: new Date(Date.now() - 10 * 86_400_000).toISOString() }).expect(201)).body.data.id;
      await staff('post', `/incidents/${old}/status`, adminToken).send({ status: 'UNDER_REVIEW', revision: 1 }).expect(200);
      const ids = async (query: string) =>
        (await staff('get', `/incidents?${query}`, adminToken).expect(200)).body.data.items.map((r: { id: string }) => r.id);
      expect(await ids('status=UNDER_REVIEW')).toEqual([old]);
      expect(await ids('type=ACCIDENT')).toEqual([accident]);
      expect(await ids(`workerId=${b.workerId}`)).toEqual([old]);
      expect(await ids('injuries=true')).toEqual([accident]);
      expect(await ids(`parcelId=${parcel.id}`)).toEqual([accident]);
      const from = new Date(Date.now() - 2 * 86_400_000).toISOString();
      expect(await ids(`from=${encodeURIComponent(from)}`)).toEqual([accident]);
      expect((await staff('get', '/incidents/counts', adminToken).expect(200)).body.data).toEqual({ NEW: 1, UNDER_REVIEW: 1, RESOLVED: 0 });
      const listed = (await staff('get', '/incidents?type=ACCIDENT', adminToken).expect(200)).body.data.items[0];
      expect(listed).toMatchObject({ driver: { id: a.workerId }, parcel: { id: parcel.id, trackingNumber: parcel.trackingNumber }, injuries: true });
    });

    it('OD-248 purge with a fake clock: photos and their rows go, the text stays with a tombstone; idempotent', async () => {
      const d = await appDriver(admin);
      const id = (await report(d.token, {}, [{ bytes: photo }, { bytes: photo }]).expect(201)).body.data.id as string;
      const service = app.get(IncidentsService);
      expect(await service.purge(new Date(Date.now() + 300 * 86_400_000))).toEqual({ reports: 0, photos: 0 });
      expect(await service.purge(new Date(Date.now() + 366 * 86_400_000))).toEqual({ reports: 1, photos: 2 });
      expect(storedFiles()).toEqual([]);
      expect(await orm().IncidentPhoto.where({ reportId: id }).all()).toEqual([]);
      const detail = (await staff('get', `/incidents/${id}`, adminToken).expect(200)).body.data;
      expect(detail.description).toBe('The van would not start this morning.');
      expect(detail.photos).toEqual([]);
      expect(detail.photosPurgedAt).not.toBeNull();
      expect(detail.history.at(-1)).toMatchObject({ kind: 'PHOTOS_PURGED', actor: null });
      expect(await service.purge(new Date(Date.now() + 400 * 86_400_000))).toEqual({ reports: 0, photos: 0 });
      // Empty retention keeps everything.
      const keep = new IncidentsService(prisma, app.get(StoredFilesService), new IncidentRateLimiter(), new ConfigService({ INCIDENT_RETENTION_DAYS: '' }));
      expect(await keep.purge(new Date(Date.now() + 9999 * 86_400_000))).toEqual({ reports: 0, photos: 0 });
    });
  });

  describe('driver inbox (OD-247)', () => {
    const types = async (workerId: string) => (await inbox(workerId)).map((n) => n.type);

    it('assignment: one PARCEL_ASSIGNED with the parcel and tracking number, no recipient data', async () => {
      const d = await appDriver(admin);
      const parcel = await shipment(admin, null);
      await staff('post', `/parcels/${parcel.id}/assignment`, adminToken).send({ revision: parcel.revision, workerId: d.workerId }).expect(201);
      const rows = await inbox(d.workerId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ type: 'PARCEL_ASSIGNED', parcelId: parcel.id, trackingNumber: parcel.trackingNumber, readAt: null });
      const listed = (await as('get', '/driver/notifications', d.token).expect(200)).body.data;
      expect(listed.items[0]).toMatchObject({ type: 'PARCEL_ASSIGNED', parcel: { id: parcel.id, trackingNumber: parcel.trackingNumber }, incident: null });
      const text = JSON.stringify([rows, listed]);
      for (const secret of Object.values(RECIPIENT)) expect(text).not.toContain(secret);
    });

    it('reassignment: the old driver hears it went away, the new one that it is his', async () => {
      const a = await appDriver(admin);
      const b = await appDriver(admin);
      const parcel = await shipment(admin, a.workerId, 'ASSIGNED');
      await staff('post', `/parcels/${parcel.id}/assignment`, adminToken).send({ revision: parcel.revision, workerId: b.workerId }).expect(201);
      expect(await types(a.workerId)).toEqual(['PARCEL_REASSIGNED_AWAY']);
      expect(await types(b.workerId)).toEqual(['PARCEL_ASSIGNED']);
    });

    it('bulk assignment: exactly one event per parcel for the driver', async () => {
      const d = await appDriver(admin);
      const parcels = [await shipment(admin, null), await shipment(admin, null), await shipment(admin, null)];
      await staff('post', '/parcels/bulk-assignment', adminToken)
        .send({ workerId: d.workerId, idempotencyKey: randomUUID(), items: parcels.map((p) => ({ id: p.id, revision: p.revision })) })
        .expect(201);
      const rows = await inbox(d.workerId);
      expect(rows.map((r) => r.parcelId).sort()).toEqual(parcels.map((p) => p.id).sort());
      expect(new Set(rows.map((r) => r.type))).toEqual(new Set(['PARCEL_ASSIGNED']));
    });

    it('back to the warehouse: PARCEL_REASSIGNED_AWAY', async () => {
      const d = await appDriver(admin);
      const warehouse = await orm().Warehouse.create({ companyId: admin.orgId, name: 'Fixture warehouse', address: 'Fixture road' });
      const parcel = await shipment(admin, d.workerId, 'ASSIGNED');
      await staff('post', `/parcels/${parcel.id}/transition`, adminToken).send({ revision: parcel.revision, status: 'AT_WAREHOUSE', warehouseId: warehouse.id }).expect(201);
      expect(await types(d.workerId)).toEqual(['PARCEL_REASSIGNED_AWAY']);
    });

    it('a return takes it away; an approved merchant cancellation is PARCEL_CANCELLED', async () => {
      const d = await appDriver(admin);
      const returned = await shipment(admin, d.workerId, 'FAILED_DELIVERY');
      await staff('post', '/returns', adminToken).send({ parcelId: returned.id, revision: returned.revision, reason: 'UNREACHABLE' }).expect(201);
      const cancelled = await shipment(admin, d.workerId, 'ASSIGNED');
      await app.get(ParcelOperationsRepository).startReturn(admin, { parcelId: cancelled.id, revision: cancelled.revision, reason: 'MERCHANT_REQUESTED' } as never);
      const rows = await inbox(d.workerId);
      expect(rows.map((r) => [r.parcelId, r.type])).toEqual([
        [returned.id, 'PARCEL_REASSIGNED_AWAY'],
        [cancelled.id, 'PARCEL_CANCELLED'],
      ]);
    });

    it('a pickup received into the driver\'s hands: PARCEL_ASSIGNED per parcel', async () => {
      const d = await appDriver(admin);
      const merchant = await orm().Merchant.create({ companyId: admin.orgId, name: 'Fictional shop', contactName: 'Owner', phone: '0591234567', pickupAddress: 'Pickup', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n, returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true });
      const pickup = await orm().PickupRequest.create({ companyId: admin.orgId, merchantId: merchant.id, method: 'COMPANY_PICKUP', pickupAddress: 'Pickup', createdBy: admin.sub, status: 'CONFIRMED', workerId: d.workerId });
      const parcel = await shipment(admin, null, 'CREATED', { merchantId: merchant.id, custody: 'MERCHANT' });
      await orm().PickupParcel.create({ companyId: admin.orgId, merchantId: merchant.id, pickupId: pickup.id, shipmentId: parcel.id });
      await app.get(MerchantPickupsService).receive(admin, pickup.id, { revision: pickup.revision, parcels: [{ parcelId: parcel.id, receipt: 'RECEIVED' }] });
      expect((await inbox(d.workerId)).map((r) => [r.parcelId, r.type])).toEqual([[parcel.id, 'PARCEL_ASSIGNED']]);
    });

    it('a field move to driver custody changes nothing for the driver and adds no event', async () => {
      const d = await appDriver(admin);
      const parcel = await shipment(admin, d.workerId, 'ASSIGNED');
      await staff('post', `/parcels/${parcel.id}/location`, adminToken).send({ revision: parcel.revision, custody: 'DRIVER', locationLabel: 'Field', locationSource: 'MANUAL_HANDOFF' }).expect(201);
      expect(await inbox(d.workerId)).toEqual([]);
    });

    it('a rolled-back change leaves no notification', async () => {
      const d = await appDriver(admin);
      const parcel = await shipment(admin, null);
      const store = app.get(ParcelStore);
      await expect(
        prisma.db.transaction(async (tx) => {
          await store.event(tx, { ...(parcel as ParcelRow), workerId: d.workerId, status: 'ASSIGNED' }, admin, 'DRIVER_ASSIGNED', undefined, 'AT_WAREHOUSE', {
            oldWorkerId: null, newWorkerId: d.workerId, oldWorkerName: null, newWorkerName: 'App Driver',
          });
          expect((await tx.orm.public.DriverNotification.where({ workerId: d.workerId }).all())).toHaveLength(1);
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await inbox(d.workerId)).toEqual([]);
    });

    it('an incident status change notifies the reporting driver with the reference and the status', async () => {
      const d = await appDriver(admin);
      const created = (await report(d.token).expect(201)).body.data;
      await staff('post', `/incidents/${created.id}/status`, adminToken).send({ status: 'UNDER_REVIEW', revision: 1 }).expect(200);
      const rows = await inbox(d.workerId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ type: 'INCIDENT_STATUS_CHANGED', incidentId: created.id, incidentReference: created.reference, incidentStatus: 'UNDER_REVIEW', parcelId: null });
    });

    it('unread count, pages, mark one, many or all; another driver\'s ids are ignored; suspended drivers too', async () => {
      const a = await appDriver(admin);
      const b = await appDriver(admin);
      for (let i = 0; i < 27; i++)
        await orm().DriverNotification.create({ companyId: admin.orgId, workerId: a.workerId, type: 'PARCEL_ASSIGNED', parcelId: randomUUID(), trackingNumber: '1000000001', createdAt: Temporal.Instant.fromEpochMilliseconds(Date.now() - i * 1000) });
      const theirs = await orm().DriverNotification.create({ companyId: admin.orgId, workerId: b.workerId, type: 'PARCEL_ASSIGNED' });
      const count = async (token: string) => (await as('get', '/driver/notifications/unread-count', token).expect(200)).body.data.unread;
      expect(await count(a.token)).toBe(27);
      const first = (await as('get', '/driver/notifications', a.token).expect(200)).body.data;
      expect(first.items).toHaveLength(25);
      const second = (await as('get', `/driver/notifications?cursor=${first.nextCursor}`, a.token).expect(200)).body.data;
      expect(second.items).toHaveLength(2);
      expect(second.nextCursor).toBeNull();
      await as('post', '/driver/notifications/read', a.token).send({ ids: [first.items[0].id] }).expect(200);
      expect(await count(a.token)).toBe(26);
      await as('post', '/driver/notifications/read', a.token).send({ ids: [first.items[1].id, first.items[2].id, theirs.id] }).expect(200);
      expect(await count(a.token)).toBe(24);
      expect((await orm().DriverNotification.where({ id: theirs.id }).first())!.readAt).toBeNull();
      await as('post', '/driver/notifications/read', a.token).send({ ids: Array.from({ length: 101 }, () => randomUUID()) }).expect(400);
      await orm().Worker.where({ id: a.workerId }).update({ status: 'SUSPENDED' });
      await as('post', '/driver/notifications/read', a.token).send({ all: true }).expect(200);
      expect(await count(a.token)).toBe(0);
      expect(await count(b.token)).toBe(1);
      // Staff tokens cannot use the driver inbox.
      await staff('get', '/driver/notifications', adminToken).expect(403);
    });

    it('OD-248 notification purge with a fake clock (default 30 days), idempotent', async () => {
      const d = await appDriver(admin);
      await orm().DriverNotification.create({ companyId: admin.orgId, workerId: d.workerId, type: 'PARCEL_ASSIGNED' });
      const service = app.get(DriverInboxService);
      expect(await service.purge(new Date(Date.now() + 29 * 86_400_000))).toBe(0);
      expect(await service.purge(new Date(Date.now() + 31 * 86_400_000))).toBe(1);
      expect(await service.purge(new Date(Date.now() + 31 * 86_400_000))).toBe(0);
      expect(await inbox(d.workerId)).toEqual([]);
    });
  });
});
