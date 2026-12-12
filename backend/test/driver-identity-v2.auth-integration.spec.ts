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
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { ResetAttemptLimiter } from '../src/modules/drivers/reset-attempt-limiter.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { generateTrackingNumber } from '../src/common/tracking-number.js';
import { addBusinessDays, businessDate } from '../src/common/business-time.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { ParcelRow } from '../src/modules/parcels/parcel-store.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

const mail = {
  sendDriverResetCode: vi.fn(async (_to: string, _code: string, _minutes: number) => undefined),
  sendDriverEmailVerification: vi.fn(async (_to: string, _url: string, _days: number) => undefined),
};
class IdentityMailModule {}
Global()(IdentityMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(IdentityMailModule);

type StaffRole = 'COMPANY_ADMIN' | 'OPERATIONS' | 'WAREHOUSE' | 'ACCOUNTANT';
// Fictional numbers (Luhn-valid and invalid), never real people.
const VALID_ID = '123456782';
const OTHER_VALID_ID = '000000018';
const BAD_CHECK_ID = '123456789';
const today = () => businessDate(Temporal.Now.instant());

describe('OD-238..OD-243 driver identity and account on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const storageDir = mkdtempSync(path.join(tmpdir(), 'fleetora-identity-'));
  const config = new ConfigService({
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'driver-identity-v2-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'driver-identity-v2-refresh-secret-0123456789abcdef',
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
  const orm = () => prisma.db.orm.public;
  const api = () => request(app.getHttpServer());
  const ctx = (bearer: string) => jwt.decode<{ orgId: string }>(bearer).orgId;
  const staff = (method: 'get' | 'post' | 'patch' | 'delete', url: string, bearer: string) =>
    api()[method](url).auth(bearer, { type: 'bearer' }).set('x-fleetora-company-context', ctx(bearer));
  const driverCall = (method: 'get' | 'post' | 'put', url: string, bearer: string) => api()[method](url).auth(bearer, { type: 'bearer' });

  const jpeg = (w = 1200, h = 800, exif = false) => {
    const image = sharp({ create: { width: w, height: h, channels: 3, background: { r: 30, g: 60, b: 120 } } }).jpeg({ quality: 80 });
    return (exif ? image.withMetadata({ exif: { IFD0: { Make: 'FixtureCam' } } }) : image).toBuffer();
  };
  let defaultJpeg: Buffer;
  const upload = (bearer: string, purpose = 'LICENSE_FRONT', bytes?: Buffer, type = 'image/jpeg') =>
    staff('post', `/drivers/documents?purpose=${purpose}`, bearer).attach('photo', bytes ?? defaultJpeg, { filename: 'license.jpg', contentType: type });
  const nextPhone = () => `05996${String(++phoneSerial).padStart(5, '0')}`;
  async function newDriver(bearer: string, overrides: Record<string, unknown>, status: number) {
    const front = (await upload(bearer).expect(201)).body.data.fileId as string;
    return staff('post', '/drivers', bearer).expect(status).send({
      name: 'Fixture Driver',
      phone: nextPhone(),
      identity: { nationalId: VALID_ID, licenseGroups: ['PRIVATE', 'MOTORCYCLE'], licenseExpiresOn: addBusinessDays(today(), 400), licenseFrontFileId: front, ...overrides },
    });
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
  /** A driver with an activated app account; returns ids and a signed-in token. */
  async function appDriver(owner: TokenPayload, fields: Record<string, unknown> = {}) {
    const phone = nextPhone();
    const worker = await prisma.Worker.create({ companyId: owner.orgId, fullName: 'App Driver', phone, status: 'OFFLINE', ...fields });
    const issued = await identity.issue(owner, worker.id);
    await identity.accept({ token: new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!, password });
    const signin = await api().post('/driver/auth/signin').send({ phone, password }).expect(200);
    return { workerId: worker.id, phone, token: signin.body.data.accessToken as string };
  }
  async function shipment(owner: TokenPayload, workerId: string | null, status: ParcelRow['status'] = 'AT_WAREHOUSE') {
    return prisma.Shipment.create({
      companyId: owner.orgId, requestedBy: owner.sub, workerId, status, custody: 'WAREHOUSE',
      trackingNumber: generateTrackingNumber(), recipientName: 'Fictional recipient', recipientPhone: '+970599123456', destination: 'Nablus', currency: 'ILS', codMinor: 0n,
    });
  }
  const storedFiles = () => (existsSync(storageDir) ? readdirSync(storageDir, { recursive: true }).map(String).filter((n) => n.endsWith('.bin')) : []);

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().DriverPasswordReset.where({ companyId }).deleteAll();
      await orm().StoredFile.where({ companyId }).deleteAll();
      await orm().PickupRequest.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length) await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().ShipmentCustodyHold.where({ companyId }).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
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
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, IdentityMailModule, AuthModule, CompaniesModule, DriverIdentityModule, DriversModule, ParcelsModule, MerchantPortalModule],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    identity = app.get(DriverIdentityService);
    defaultJpeg = await jpeg();
  });
  beforeEach(async () => {
    await cleanup();
    rmSync(storageDir, { recursive: true, force: true });
    mail.sendDriverResetCode.mockClear();
    mail.sendDriverEmailVerification.mockClear();
    app.get(ResetAttemptLimiter).clear('+970599600001');
    admin = await company('Identity fixture');
    foreignAdmin = await company('Foreign identity fixture');
    adminToken = await staffToken(admin, 'COMPANY_ADMIN');
    foreignToken = await staffToken(foreignAdmin, 'COMPANY_ADMIN');
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) { await cleanup(); await prisma.db.close(); }
    rmSync(storageDir, { recursive: true, force: true });
  });

  describe('create and edit (D1-D3)', () => {
    it('creates a driver with identity: masked ID, license summary, encrypted ID, attached front photo', async () => {
      const created = (await newDriver(adminToken, {}, 201)).body.data;
      expect(created.warnings).toBeUndefined();
      expect(created.driver).toMatchObject({
        nationalIdMasked: '••••••782',
        identityComplete: true,
        license: { groups: ['MOTORCYCLE', 'PRIVATE'], authority: 'PALESTINIAN_MOTC', status: 'OK', frontPhoto: true, backPhoto: false },
        profilePhoto: false,
      });
      expect(JSON.stringify(created)).not.toContain(VALID_ID);
      const row = await orm().Worker.where({ id: created.driver.id }).first();
      expect(row!.nationalIdCipher).toBeTruthy();
      expect(row!.nationalIdCipher).not.toContain(VALID_ID);
      expect(Buffer.from(row!.nationalIdCipher!, 'base64').includes(Buffer.from(VALID_ID))).toBe(false);
      expect(row!.nationalIdHash).toMatch(/^[0-9a-f]{64}$/);
      const file = await orm().StoredFile.where({ id: row!.licenseFrontFileId! }).first();
      expect(file!.attachedAt).not.toBeNull();
      expect(storedFiles()).toHaveLength(1);
      expect(storedFiles()[0]).toContain('license_front');
      const sealed = readFileSync(path.join(storageDir, storedFiles()[0]!));
      expect(sealed.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    });
    it('normalizes Arabic-Indic digits and warns (never blocks) on a check-digit mismatch', async () => {
      const arabic = (await newDriver(adminToken, { nationalId: '١٢٣ ٤٥٦ ٧٨٢' }, 201)).body.data;
      expect(arabic.driver.nationalIdMasked).toBe('••••••782');
      const warned = (await newDriver(adminToken, { nationalId: BAD_CHECK_ID }, 201)).body.data;
      expect(warned.warnings).toEqual(['NATIONAL_ID_CHECK_DIGIT']);
    });
    it('requires the D2 fields for a new driver, rejects a bad ID or a past expiry', async () => {
      const missing = await staff('post', '/drivers', adminToken).send({ name: 'No Data', phone: nextPhone(), identity: {} }).expect(400);
      expect(missing.body).toMatchObject({ code: 'DRIVER_IDENTITY_REQUIRED', details: { fields: ['nationalId', 'licenseGroups', 'licenseExpiresOn', 'licenseFrontFileId'] } });
      expect((await newDriver(adminToken, { nationalId: '12345' }, 400)).body.code).toBe('NATIONAL_ID_INVALID');
      expect((await newDriver(adminToken, { licenseExpiresOn: addBusinessDays(today(), -1) }, 400)).body.code).toBe('LICENSE_EXPIRY_PAST');
      expect((await newDriver(adminToken, { licenseExpiresOn: '2027-02-30' }, 400)).body.code).toBe('LICENSE_EXPIRY_INVALID');
      expect((await newDriver(adminToken, { licenseGroups: ['TRUCK'] }, 400)).body.message).toBeTruthy();
      expect(await orm().Worker.where({ companyId: admin.orgId }).all()).toHaveLength(0);
    });
    it('the old create contract still works without identity and shows incomplete data', async () => {
      const old = (await staff('post', '/drivers', adminToken).send({ name: 'Old Client', phone: nextPhone() }).expect(201)).body.data;
      expect(old.driver).toMatchObject({ name: 'Old Client', nationalIdMasked: null, identityComplete: false, license: { status: 'INCOMPLETE', groups: [] } });
    });
    it('duplicate ID in the same company is 409; another company may use it and learns nothing', async () => {
      await newDriver(adminToken, {}, 201);
      const duplicate = await newDriver(adminToken, {}, 409);
      expect(duplicate.body).toMatchObject({ code: 'DRIVER_ID_ALREADY_EXISTS' });
      const foreign = await newDriver(foreignToken, {}, 201);
      expect(JSON.stringify(foreign.body)).not.toMatch(/Identity fixture|DRIVER_ID_ALREADY_EXISTS/);
      // An edit that would collide is refused as well.
      const second = (await newDriver(adminToken, { nationalId: OTHER_VALID_ID }, 201)).body.data.driver;
      expect((await staff('patch', `/drivers/${second.id}`, adminToken).send({ name: 'Fixture Driver', phone: second.phone, identity: { nationalId: VALID_ID } }).expect(409)).body.code).toBe('DRIVER_ID_ALREADY_EXISTS');
    });
    it('edits replace and clear documents; the replaced file is deleted; another company file is refused', async () => {
      const driver = (await newDriver(adminToken, {}, 201)).body.data.driver;
      const back = (await upload(adminToken, 'LICENSE_BACK').expect(201)).body.data.fileId;
      const front2 = (await upload(adminToken).expect(201)).body.data.fileId;
      const patched = (await staff('patch', `/drivers/${driver.id}`, adminToken).send({ name: driver.name, phone: driver.phone, identity: { licenseBackFileId: back, licenseFrontFileId: front2, licensePrintedCode: 'C1', licenseNumber: 'L-778', licenseAuthority: 'ISRAELI' } }).expect(200)).body.data.driver;
      expect(patched.license).toMatchObject({ printedCode: 'C1', number: 'L-778', authority: 'ISRAELI', backPhoto: true });
      expect(storedFiles()).toHaveLength(2);
      await staff('delete', `/drivers/${driver.id}/documents/LICENSE_BACK`, adminToken).expect(200);
      expect(storedFiles()).toHaveLength(1);
      const foreignFile = (await upload(foreignToken).expect(201)).body.data.fileId;
      expect((await staff('patch', `/drivers/${driver.id}`, adminToken).send({ name: driver.name, phone: driver.phone, identity: { licenseFrontFileId: foreignFile } }).expect(400)).body.code).toBe('DOCUMENT_INVALID');
      // A used file cannot be attached twice.
      expect((await staff('patch', `/drivers/${driver.id}`, adminToken).send({ name: driver.name, phone: driver.phone, identity: { licenseBackFileId: front2 } }).expect(400)).body.code).toBe('DOCUMENT_INVALID');
    });
    it('rejects non-JPEG, oversized and broken uploads and strips EXIF', async () => {
      const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
      expect((await upload(adminToken, 'LICENSE_FRONT', png, 'image/png').expect(415)).body.code).toBe('FILE_TYPE');
      expect((await upload(adminToken, 'LICENSE_FRONT', png, 'image/jpeg').expect(415)).body.code).toBe('FILE_TYPE');
      expect((await upload(adminToken, 'LICENSE_FRONT', Buffer.alloc(2 * 1024 * 1024 + 1, 0xff)).expect(413)).body.code).toBe('FILE_TOO_LARGE');
      expect((await upload(adminToken, 'LICENSE_FRONT', Buffer.concat([await jpeg(), Buffer.from('tail')])).expect(400)).body.code).toBe('FILE_INVALID_IMAGE');
      const driver = (await newDriver(adminToken, {}, 201)).body.data.driver;
      const exifFront = (await upload(adminToken, 'LICENSE_FRONT', await jpeg(1200, 800, true)).expect(201)).body.data.fileId;
      await staff('patch', `/drivers/${driver.id}`, adminToken).send({ name: driver.name, phone: driver.phone, identity: { licenseFrontFileId: exifFront } }).expect(200);
      const image = await staff('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, adminToken).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
      expect(image.headers['cache-control']).toBe('private, no-store');
      expect((image.body as Buffer).includes(Buffer.from('FixtureCam'))).toBe(false);
    });
  });

  describe('permissions, audit, list (D3, D5)', () => {
    it('role matrix: OPERATIONS may act; ACCOUNTANT, WAREHOUSE and drivers get 403', async () => {
      const driver = (await newDriver(adminToken, {}, 201)).body.data.driver;
      const operations = await staffToken(admin, 'OPERATIONS');
      expect((await staff('post', `/drivers/${driver.id}/national-id/reveal`, operations).expect(200)).body.data.nationalId).toBe(VALID_ID);
      await staff('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, operations).expect(200);
      for (const role of ['ACCOUNTANT', 'WAREHOUSE'] as const) {
        const bearer = await staffToken(admin, role);
        await staff('post', `/drivers/${driver.id}/national-id/reveal`, bearer).expect(403);
        await staff('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, bearer).expect(403);
        await staff('get', '/drivers', bearer).expect(403);
        await upload(bearer).expect(403);
      }
      const app1 = await appDriver(admin);
      await driverCall('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, app1.token).set('x-fleetora-company-context', admin.orgId).expect(403);
    });
    it('reveal and document views are audited with ids only; another company sees 404', async () => {
      const driver = (await newDriver(adminToken, {}, 201)).body.data.driver;
      await staff('post', `/drivers/${driver.id}/national-id/reveal`, adminToken).expect(200);
      await staff('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, adminToken).expect(200);
      const events = await orm().DriverAccessEvent.where({ companyId: admin.orgId, workerId: driver.id }).all();
      expect(events.map((e) => e.action).sort()).toEqual(['DRIVER_LICENSE_PHOTO_VIEWED', 'NATIONAL_ID_REVEALED']);
      expect(JSON.stringify(events)).not.toContain(VALID_ID);
      await staff('post', `/drivers/${driver.id}/national-id/reveal`, foreignToken).expect(404);
      await staff('get', `/drivers/${driver.id}/documents/LICENSE_FRONT`, foreignToken).expect(404);
    });
    it('lists masked IDs, filters by license status and finds the exact full ID by hash only', async () => {
      const ok = (await newDriver(adminToken, {}, 201)).body.data.driver;
      const soon = (await newDriver(adminToken, { nationalId: OTHER_VALID_ID, licenseExpiresOn: addBusinessDays(today(), 5) }, 201)).body.data.driver;
      const expired = await prisma.Worker.create({ companyId: admin.orgId, fullName: 'Expired Driver', phone: nextPhone(), status: 'OFFLINE', licenseGroups: 'PRIVATE', licenseExpiresOn: addBusinessDays(today(), -1) });
      const old = await prisma.Worker.create({ companyId: admin.orgId, fullName: 'Old Driver', phone: nextPhone(), status: 'OFFLINE' });
      const ids = async (query: string) => (await staff('get', `/drivers?${query}`, adminToken).expect(200)).body.data.items.map((d: { id: string }) => d.id).sort();
      expect(await ids('licenseStatus=OK')).toEqual([ok.id]);
      expect(await ids('licenseStatus=EXPIRING')).toEqual([soon.id]);
      expect(await ids('licenseStatus=EXPIRED')).toEqual([expired.id]);
      expect(await ids('licenseStatus=INCOMPLETE')).toEqual([old.id]);
      expect(await ids(`search=${VALID_ID}`)).toEqual([ok.id]);
      expect(await ids('search=12345678')).toEqual([]);
      const listed = (await staff('get', '/drivers', adminToken).expect(200)).body.data.items;
      expect(listed.find((d: { id: string }) => d.id === soon.id).license.status).toBe('EXPIRING_7');
      expect(JSON.stringify(listed)).not.toContain(VALID_ID);
      expect((await staff('get', '/drivers/counts?licenseStatus=EXPIRED', adminToken).expect(200)).body.data.total).toBe(1);
      // The same full ID searched from another company finds nothing.
      expect((await staff('get', `/drivers?search=${VALID_ID}`, foreignToken).expect(200)).body.data.items).toEqual([]);
    });
  });

  describe('D4 expired license blocks new assignments', () => {
    it('blocks single, bulk, reassign, field hand-over and pickup; leaves missing data and existing work alone', async () => {
      const expired = await prisma.Worker.create({ companyId: admin.orgId, fullName: 'Expired', phone: nextPhone(), status: 'OFFLINE', licenseGroups: 'PRIVATE', licenseExpiresOn: addBusinessDays(today(), -1) });
      const noData = await prisma.Worker.create({ companyId: admin.orgId, fullName: 'No data', phone: nextPhone(), status: 'OFFLINE' });
      const valid = await prisma.Worker.create({ companyId: admin.orgId, fullName: 'Valid', phone: nextPhone(), status: 'OFFLINE', licenseGroups: 'PRIVATE', licenseExpiresOn: today() });
      const a = await shipment(admin, null);
      const single = await staff('post', `/parcels/${a.id}/assignment`, adminToken).send({ revision: a.revision, workerId: expired.id }).expect(409);
      expect(single.body.code).toBe('DRIVER_LICENSE_EXPIRED');
      const b = await shipment(admin, null);
      const bulk = await staff('post', '/parcels/bulk-assignment', adminToken).send({ workerId: expired.id, items: [{ id: b.id, revision: b.revision }] }).expect(409);
      expect(bulk.body.code).toBe('DRIVER_LICENSE_EXPIRED');
      // Valid through today, and missing data never blocks.
      await staff('post', `/parcels/${a.id}/assignment`, adminToken).send({ revision: a.revision, workerId: valid.id }).expect(201);
      await staff('post', `/parcels/${b.id}/assignment`, adminToken).send({ revision: b.revision, workerId: noData.id }).expect(201);
      const reassigned = await orm().Shipment.where({ id: a.id }).first();
      expect((await staff('post', `/parcels/${a.id}/assignment`, adminToken).send({ revision: reassigned!.revision, workerId: expired.id }).expect(409)).body.code).toBe('DRIVER_LICENSE_EXPIRED');
      // Existing work of a driver whose license expires later is untouched.
      const held = await shipment(admin, expired.id, 'ASSIGNED');
      expect((await orm().Shipment.where({ id: held.id }).first())!.workerId).toBe(expired.id);
      const move = await staff('post', `/parcels/${held.id}/location`, adminToken).send({ revision: held.revision, custody: 'DRIVER', locationLabel: 'Field', locationSource: 'MANUAL_HANDOFF' }).expect(409);
      expect(move.body.code).toBe('DRIVER_LICENSE_EXPIRED');
      const merchant = await orm().Merchant.create({ companyId: admin.orgId, name: 'Fictional shop', contactName: 'Owner', phone: '0591234567', pickupAddress: 'Pickup', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n, returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true });
      const pickup = await orm().PickupRequest.create({ companyId: admin.orgId, merchantId: merchant.id, method: 'COMPANY_PICKUP', pickupAddress: 'Pickup', createdBy: admin.sub });
      await expect(app.get(MerchantPickupsService).review(admin, pickup.id, { revision: 1, action: 'CANCEL', workerId: expired.id })).rejects.toMatchObject({ response: { code: 'DRIVER_LICENSE_EXPIRED' } });
    });
  });

  describe('driver account (D6)', () => {
    it('me shows the masked ID and license status; never the full ID or photos', async () => {
      const d = await appDriver(admin, { nationalIdLast3: '782', nationalIdCipher: 'x', nationalIdHash: 'y'.repeat(64), licenseGroups: 'PRIVATE', licenseExpiresOn: addBusinessDays(today(), 10) });
      const me = (await driverCall('get', '/driver/auth/me', d.token).expect(200)).body.data;
      expect(me).toMatchObject({ workerId: d.workerId, nationalIdMasked: '••••••782', license: { groups: ['PRIVATE'], status: 'INCOMPLETE' }, profilePhoto: false, mustChangePassword: false });
      expect(Object.keys(me.license).sort()).toEqual(['expiresOn', 'groups', 'status']);
    });
    it('profile photo: own only, JPEG, 300 KB max, replaced file deleted, staff can view', async () => {
      const d = await appDriver(admin);
      await driverCall('get', '/driver/me/photo', d.token).expect(404);
      const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#fff' } }).png().toBuffer();
      expect((await driverCall('put', '/driver/me/photo', d.token).attach('photo', png, { filename: 'p.png', contentType: 'image/png' }).expect(415)).body.code).toBe('FILE_TYPE');
      expect((await driverCall('put', '/driver/me/photo', d.token).attach('photo', Buffer.alloc(300 * 1024 + 1, 0xff), { filename: 'p.jpg', contentType: 'image/jpeg' }).expect(413)).body.code).toBe('FILE_TOO_LARGE');
      await driverCall('put', '/driver/me/photo', d.token).attach('photo', await jpeg(800, 800), { filename: 'p.jpg', contentType: 'image/jpeg' }).expect(200);
      await driverCall('put', '/driver/me/photo', d.token).attach('photo', await jpeg(600, 600), { filename: 'p.jpg', contentType: 'image/jpeg' }).expect(200);
      expect(storedFiles()).toHaveLength(1);
      const own = await driverCall('get', '/driver/me/photo', d.token).expect(200);
      expect(own.headers['cache-control']).toBe('private, no-store');
      expect((await sharp(own.body as Buffer).metadata()).width).toBe(512);
      await staff('get', `/drivers/${d.workerId}/documents/PROFILE_PHOTO`, adminToken).expect(200);
      expect((await driverCall('get', '/driver/auth/me', d.token).expect(200)).body.data.profilePhoto).toBe(true);
    });
    it('change password: wrong current refused; success returns a session and ends the others', async () => {
      const d = await appDriver(admin);
      expect((await driverCall('post', '/driver/auth/change-password', d.token).send({ currentPassword: 'Wrong123', newPassword: 'Newpass1A' }).expect(400)).body.code).toBe('CURRENT_PASSWORD_INVALID');
      await driverCall('post', '/driver/auth/change-password', d.token).send({ currentPassword: password, newPassword: 'short' }).expect(400);
      const changed = (await driverCall('post', '/driver/auth/change-password', d.token).send({ currentPassword: password, newPassword: 'Newpass1A' }).expect(200)).body.data;
      expect(changed.accessToken).toBeTruthy();
      await driverCall('get', '/driver/auth/me', d.token).expect(401);
      await driverCall('get', '/driver/auth/me', changed.accessToken).expect(200);
      await api().post('/driver/auth/signin').send({ phone: d.phone, password }).expect(401);
      await api().post('/driver/auth/signin').send({ phone: d.phone, password: 'Newpass1A' }).expect(200);
    });
    it('staff reset: one-time temporary password, sessions end, the change is forced and audited', async () => {
      const d = await appDriver(admin);
      const operations = await staffToken(admin, 'OPERATIONS');
      const reset = (await staff('post', `/drivers/${d.workerId}/password-reset`, operations).expect(200)).body.data;
      expect(reset.temporaryPassword).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9]).{10}$/);
      await driverCall('get', '/driver/auth/me', d.token).expect(401);
      const signin = (await api().post('/driver/auth/signin').send({ phone: d.phone, password: reset.temporaryPassword }).expect(200)).body.data;
      expect(signin.user.mustChangePassword).toBe(true);
      expect((await driverCall('get', '/driver/tasks', signin.accessToken).expect(403)).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await driverCall('get', '/driver/auth/me', signin.accessToken).expect(200)).body.data.mustChangePassword).toBe(true);
      await driverCall('get', '/driver/app-config', signin.accessToken).expect(200);
      const changed = (await driverCall('post', '/driver/auth/change-password', signin.accessToken).send({ currentPassword: reset.temporaryPassword, newPassword: 'Mine1234X' }).expect(200)).body.data;
      expect(changed.user.mustChangePassword).toBeUndefined();
      await driverCall('get', '/driver/tasks', changed.accessToken).expect(200);
      const actions = (await orm().DriverAccessEvent.where({ workerId: d.workerId }).all()).map((e) => e.action);
      expect(actions).toEqual(expect.arrayContaining(['DRIVER_PASSWORD_RESET_BY_STAFF', 'DRIVER_PASSWORD_CHANGED']));
      for (const role of ['ACCOUNTANT', 'WAREHOUSE'] as const) await staff('post', `/drivers/${d.workerId}/password-reset`, await staffToken(admin, role)).expect(403);
      await staff('post', `/drivers/${d.workerId}/password-reset`, foreignToken).expect(404);
    });
    it('email confirmation link verifies the recovery email', async () => {
      const driver = (await newDriver(adminToken, { email: 'driver@example.invalid' }, 201)).body.data.driver;
      expect(driver).toMatchObject({ email: 'driver@example.invalid', emailVerified: false });
      expect(mail.sendDriverEmailVerification).toHaveBeenCalledTimes(1);
      const token = new URLSearchParams(new URL(mail.sendDriverEmailVerification.mock.calls[0]![1]).hash.slice(1)).get('token')!;
      await api().post('/driver/email/verify').send({ token }).expect(200);
      await api().post('/driver/email/verify').send({ token }).expect(400);
      expect((await staff('get', `/drivers/${driver.id}`, adminToken).expect(200)).body.data.driver.emailVerified).toBe(true);
    });
    it('forgot password: uniform answers, single-use code, attempt limits, expiry, resend spacing', async () => {
      const d = await appDriver(admin, { email: 'reset@example.invalid', emailVerifiedAt: Temporal.Now.instant() });
      const noEmail = await appDriver(admin);
      const ask = (phone: string) => api().post('/driver/auth/forgot-password').send({ phone }).expect(200);
      const known = (await ask(d.phone)).body.data;
      const unknown = (await ask('0599999998')).body.data;
      const withoutEmail = (await ask(noEmail.phone)).body.data;
      expect(unknown).toEqual(known);
      expect(withoutEmail).toEqual(known);
      await vi.waitFor(() => expect(mail.sendDriverResetCode).toHaveBeenCalledTimes(1));
      const code = mail.sendDriverResetCode.mock.calls[0]![1];
      expect(code).toMatch(/^[0-9]{6}$/);
      // A second request within 60 s sends nothing new.
      await ask(d.phone);
      expect(mail.sendDriverResetCode).toHaveBeenCalledTimes(1);
      const confirm = (phone: string, c: string) => api().post('/driver/auth/forgot-password/confirm').send({ phone, code: c, newPassword: 'Reset123A' });
      const wrong = code === '000000' ? '000001' : '000000';
      expect((await confirm(d.phone, wrong).expect(400)).body).toMatchObject({ code: 'RESET_CODE_INVALID', details: { attemptsRemaining: 4 } });
      expect((await confirm('0599999998', wrong).expect(400)).body).toMatchObject({ code: 'RESET_CODE_INVALID', details: { attemptsRemaining: 4 } });
      await confirm(d.phone, code).expect(200);
      expect((await confirm(d.phone, code).expect(400)).body.code).toBe('RESET_CODE_INVALID');
      await api().post('/driver/auth/signin').send({ phone: d.phone, password: 'Reset123A' }).expect(200);
      await driverCall('get', '/driver/auth/me', d.token).expect(401);
      // Expiry: a stored code past its time is refused.
      const user = await orm().DriverAccount.where({ workerId: d.workerId }).first();
      await orm().DriverPasswordReset.create({ companyId: admin.orgId, userId: user!.userId, codeHash: '$2b$04$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali', expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) });
      expect((await confirm(d.phone, '123456').expect(400)).body.code).toBe('RESET_CODE_INVALID');
      // Five failures per phone lock it.
      for (let i = 0; i < 2; i++) await confirm('0599999998', wrong);
      await confirm('0599999998', wrong).expect(400);
      expect((await confirm('0599999998', wrong).expect(429)).body.code).toBe('RESET_CODE_LOCKED');
      expect((await confirm('0599999998', wrong).expect(429)).body.code).toBe('RESET_CODE_LOCKED');
    });
  });
});
