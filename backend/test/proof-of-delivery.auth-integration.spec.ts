import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Global, Logger, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { DriverIdentityModule } from '../src/modules/drivers/driver-identity.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../src/modules/drivers/driver-identity.service.js';
import { DriverAuthService } from '../src/modules/drivers/driver-auth.service.js';
import { ProofsService } from '../src/modules/proofs/proofs.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TokenService } from '../src/modules/auth/token/token.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { generateTrackingNumber } from '../src/common/tracking-number.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { ParcelRow } from '../src/modules/parcels/parcel-store.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class ProofMailModule {}
Global()(ProofMailModule);
Module({ providers: [{ provide: MailService, useValue: {} }], exports: [MailService] })(ProofMailModule);

type Status = ParcelRow['status'];
type StaffRole = 'COMPANY_ADMIN' | 'OPERATIONS' | 'WAREHOUSE' | 'ACCOUNTANT';
const RECIPIENT = 'Fictional Recipient Name';

const jpeg = (width = 1280, height = 960, exif = false) => {
  const image = sharp({ create: { width, height, channels: 3, background: { r: 40, g: 100, b: 170 } } }).jpeg({ quality: 80 });
  return (exif ? image.withMetadata({ exif: { IFD0: { Make: 'FixtureCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '32/1 13/1 0/1' } } }) : image).toBuffer();
};
const key = () => `pod-${randomUUID()}`;

describe('OD-235 proof of delivery on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const password = 'Driver123';
  const storageDir = mkdtempSync(path.join(tmpdir(), 'fleetora-pod-'));
  const base = {
    SALT_ROUNDS: 4,
    FRONTEND_URL: 'https://fleetora.example.invalid',
    ACCESS_TOKEN_SECRET: 'proof-of-delivery-access-secret-0123456789abcdef',
    REFRESH_TOKEN_SECRET: 'proof-of-delivery-refresh-secret-0123456789abcdef',
    DRIVER_COD_DELIVERY_ENABLED: 'true',
  };
  const onConfig = new ConfigService({ ...base, DRIVER_POD_ENABLED: 'true', POD_ENCRYPTION_KEY: randomBytes(32).toString('base64'), DRIVER_POD_STORAGE_DIR: storageDir, DRIVER_POD_RETENTION_DAYS: '180' });
  const offConfig = new ConfigService({ ...base });
  const jwt = new JwtService();
  let prisma: PrismaService;
  let app: INestApplication, offApp: INestApplication;
  let identity: DriverIdentityService, login: DriverAuthService, drivers: DriversService, proofs: ProofsService;
  const tokens = new TokenService(jwt, onConfig);
  let admin: TokenPayload, foreignAdmin: TokenPayload;
  type Signed = { workerId: string; userId: string; token: string };
  let me: Signed, other: Signed, foreign: Signed;
  let phoneSerial = 0;
  const orm = () => prisma.db.orm.public;
  const api = () => request(app.getHttpServer());

  async function build(config: ConfigService) {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, ProofMailModule, AuthModule, CompaniesModule, DriverIdentityModule, DriversModule],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    const nest = module.createNestApplication({ logger: false });
    nest.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    nest.useGlobalInterceptors(new TransformInterceptor());
    nest.useGlobalFilters(new HttpExceptionFilter());
    await nest.listen(0, '127.0.0.1');
    return nest;
  }
  async function company(name: string): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name });
    companies.push(row.id);
    const user = await prisma.User.create({ companyId: row.id, fullName: `${name} administrator`, email: `${randomUUID()}@example.invalid`, role: 'COMPANY_ADMIN', password: randomUUID(), isActive: true, isEmailVerified: true });
    return { sub: user.id, orgId: row.id, email: user.email ?? '', role: 'COMPANY_ADMIN' };
  }
  async function staff(owner: TokenPayload, role: StaffRole) {
    if (role === 'COMPANY_ADMIN') return tokens.generateAccessToken(owner);
    const user = await prisma.User.create({ companyId: owner.orgId, fullName: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`, role, password: randomUUID(), isActive: true, isEmailVerified: true });
    return tokens.generateAccessToken({ sub: user.id, orgId: owner.orgId, email: user.email ?? '', role });
  }
  async function driver(owner: TokenPayload, name: string): Promise<Signed> {
    const phone = `05995${String(++phoneSerial).padStart(5, '0')}`;
    const worker = await prisma.Worker.create({ companyId: owner.orgId, fullName: name, phone, status: 'OFFLINE' });
    const issued = await identity.issue(owner, worker.id);
    const token = new URLSearchParams(new URL(issued.url).hash.slice(1)).get('token')!;
    await identity.accept({ token, password });
    const session = await login.signin(phone, password);
    const account = await orm().DriverAccount.where({ workerId: worker.id }).first();
    return { workerId: worker.id, userId: account!.userId, token: session.accessToken };
  }
  async function merchant(owner: TokenPayload) {
    return orm().Merchant.create({ companyId: owner.orgId, name: 'Fictional boutique', contactName: 'Owner', phone: '0591234567', pickupAddress: 'Pickup address', city: 'Nablus', currency: 'ILS', deliveryFeeMinor: 1500n, returnFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true });
  }
  async function shipment(owner: TokenPayload, workerId: string | null, status: Status = 'OUT_FOR_DELIVERY', fields: Record<string, unknown> = {}) {
    return prisma.Shipment.create({
      companyId: owner.orgId, requestedBy: owner.sub, workerId, status, custody: status === 'OUT_FOR_DELIVERY' ? 'DRIVER' : 'WAREHOUSE',
      trackingNumber: generateTrackingNumber(), recipientName: 'Fictional recipient', recipientPhone: '+970599123456', destination: 'Nablus, Rafidia Street', currency: 'ILS', codMinor: 0n, ...fields,
    });
  }
  const policy = (owner: TokenPayload, value: string) => orm().Company.where({ id: owner.orgId }).update({ proofOfDeliveryPolicy: value });
  const upload = (bearer: string, id: string, bytes: Buffer | null, idempotencyKey: string | null = key(), type = 'image/jpeg', target = app) => {
    const call = request(target.getHttpServer()).post(`/driver/parcels/${id}/proof`).auth(bearer, { type: 'bearer' });
    if (idempotencyKey) call.set('Idempotency-Key', idempotencyKey);
    return bytes ? call.attach('photo', bytes, { filename: 'photo.jpg', contentType: type }) : call;
  };
  const delivered = (bearer: string, id: string, body: Record<string, unknown>, target = app) =>
    request(target.getHttpServer()).post(`/driver/parcels/${id}/delivered`).auth(bearer, { type: 'bearer' }).send(body);
  const staffGet = (bearer: string, url: string) =>
    api().get(url).auth(bearer, { type: 'bearer' }).set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(bearer).orgId);
  const storedFiles = () => existsSync(storageDir) ? readdirSync(storageDir, { recursive: true }).map(String).filter((name) => name.endsWith('.bin')) : [];

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().DeliveryProof.where({ companyId }).deleteAll();
      await orm().ProofPhoto.where({ companyId }).deleteAll();
      await orm().MerchantProofPolicy.where({ companyId }).deleteAll();
      await orm().MerchantLedgerEntry.where({ companyId }).deleteAll();
      await orm().CodCollection.where({ companyId }).deleteAll();
      await orm().MonetaryRequest.where({ companyId }).deleteAll();
      await orm().ParcelAttempt.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length) await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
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
    app = await build(onConfig);
    offApp = await build(offConfig);
    identity = app.get(DriverIdentityService);
    login = app.get(DriverAuthService);
    drivers = app.get(DriversService);
    proofs = app.get(ProofsService);
  });
  beforeEach(async () => {
    await cleanup();
    // Each test starts with an empty photo folder, so file counts are its own.
    rmSync(storageDir, { recursive: true, force: true });
    admin = await company('Proof fixture');
    foreignAdmin = await company('Foreign proof fixture');
    me = await driver(admin, 'Driver one');
    other = await driver(admin, 'Driver two');
    foreign = await driver(foreignAdmin, 'Foreign driver');
  });
  afterAll(async () => {
    await app?.close();
    await offApp?.close();
    if (prisma) { await cleanup(); await prisma.db.close(); }
    rmSync(storageDir, { recursive: true, force: true });
  });

  describe('POST /driver/parcels/:id/proof', () => {
    it('stores one encrypted, re-encoded photo without EXIF; a replay returns the same proofId', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const idempotencyKey = key();
      const original = await jpeg(1280, 960, true);
      const first = (await upload(me.token, parcel.id, original, idempotencyKey).expect(201)).body.data;
      expect(first).toEqual({ proofId: expect.any(String) });
      const replay = (await upload(me.token, parcel.id, original, idempotencyKey).expect(201)).body.data;
      expect(replay.proofId).toBe(first.proofId);
      const rows = await orm().ProofPhoto.where({ shipmentId: parcel.id }).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ companyId: admin.orgId, actorId: me.userId, workerId: me.workerId, width: 1280, height: 960, attachedAt: null, purgedAt: null });
      expect(rows[0].storageKey).toMatch(/^[0-9a-f-]{36}$/);
      expect(storedFiles()).toHaveLength(1);
      const sealed = readFileSync(path.join(storageDir, storedFiles()[0]));
      expect(sealed.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
      expect(storedFiles()[0]).not.toContain(parcel.trackingNumber!);
      const plain = await proofs.readStored(rows[0].storageKey!);
      expect((await sharp(plain).metadata()).exif).toBeUndefined();
      expect(plain.includes(Buffer.from('FixtureCam'))).toBe(false);
      expect(rows[0].byteSize).toBe(plain.length);
      // The same key with other bytes is refused.
      expect((await upload(me.token, parcel.id, await jpeg(800, 600), idempotencyKey).expect(409)).body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('refuses empty, too large, wrong type, wrong magic bytes, corrupted and a missing key with stable codes; nothing is stored', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const good = await jpeg();
      const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
      const cases: Array<[Buffer | null, string, number, string]> = [
        [Buffer.alloc(0), 'image/jpeg', 400, 'PROOF_EMPTY'],
        [Buffer.concat([good, randomBytes(1_600_000)]), 'image/jpeg', 413, 'PROOF_TOO_LARGE'],
        [good, 'image/png', 415, 'PROOF_TYPE'],
        [png, 'image/jpeg', 415, 'PROOF_TYPE'],
        [good.subarray(0, Math.floor(good.length / 2)), 'image/jpeg', 400, 'PROOF_INVALID_IMAGE'],
        [await jpeg(120, 120), 'image/jpeg', 400, 'PROOF_DIMENSIONS'],
        [null, 'image/jpeg', 400, 'PROOF_FILE_REQUIRED'],
      ];
      for (const [bytes, type, status, code] of cases) {
        const response = await upload(me.token, parcel.id, bytes, key(), type);
        expect(response.status, code).toBe(status);
        expect(response.body.code, code).toBe(code);
      }
      const noKey = await upload(me.token, parcel.id, good, null).expect(400);
      expect(noKey.body.code).toBe('PROOF_KEY_REQUIRED');
      expect(await orm().ProofPhoto.where({ shipmentId: parcel.id }).all()).toHaveLength(0);
      expect(storedFiles()).toHaveLength(0);
    });

    it('only the assigned driver, only out for delivery, only when the policy is PHOTO; suspended 403; staff 403', async () => {
      await policy(admin, 'PHOTO');
      const good = await jpeg();
      const others = [await shipment(admin, other.workerId), await shipment(foreignAdmin, foreign.workerId), await shipment(admin, null)];
      for (const parcel of others) expect((await upload(me.token, parcel.id, good).expect(404)).body.code).toBe('PARCEL_NOT_FOUND');
      const assigned = await shipment(admin, me.workerId, 'ASSIGNED');
      expect((await upload(me.token, assigned.id, good).expect(409)).body.code).toBe('INVALID_TRANSITION');
      await policy(admin, 'RECIPIENT_NAME');
      const out = await shipment(admin, me.workerId);
      expect((await upload(me.token, out.id, good).expect(409)).body.code).toBe('PROOF_NOT_REQUIRED');
      await policy(admin, 'PHOTO');
      await drivers.setSuspended(admin, me.workerId, true, 'Fixture suspension');
      expect((await upload(me.token, out.id, good).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
      await drivers.setSuspended(admin, me.workerId, false);
      expect((await upload(await staff(admin, 'COMPANY_ADMIN'), out.id, good).expect(403)).body.code).toBe('DRIVER_REQUIRED');
      expect(storedFiles()).toHaveLength(0);
      // Flag off: the endpoint refuses and stores nothing.
      expect((await upload(me.token, out.id, good, key(), 'image/jpeg', offApp).expect(409)).body.code).toBe('PROOF_DISABLED');
    });
  });

  describe('delivered with each policy', () => {
    it('NONE: exactly as before; a name or proofId sent anyway is ignored and nothing is stored', async () => {
      const parcel = await shipment(admin, me.workerId);
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: RECIPIENT, proofId: randomUUID() }).expect(200);
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).all()).toHaveLength(0);
      expect((await orm().Shipment.where({ id: parcel.id }).first())!.status).toBe('DELIVERED');
    });

    it('RECIPIENT_NAME: required, 2..80 after trimming; stored with the delivered attempt', async () => {
      await policy(admin, 'RECIPIENT_NAME');
      const parcel = await shipment(admin, me.workerId);
      expect((await delivered(me.token, parcel.id, { revision: parcel.revision }).expect(409)).body.code).toBe('PROOF_REQUIRED');
      for (const recipientName of ['  A  ', 'x'.repeat(81)])
        expect((await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName }).expect(409)).body.code, recipientName).toBe('PROOF_INVALID');
      expect((await orm().Shipment.where({ id: parcel.id }).first())!.status).toBe('OUT_FOR_DELIVERY');
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: `  ${RECIPIENT}  ` }).expect(200);
      const attempt = await orm().ParcelAttempt.where({ shipmentId: parcel.id, outcome: 'DELIVERED' }).first();
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).first()).toMatchObject({ attemptId: attempt!.id, recipientName: RECIPIENT, photoId: null, actorId: me.userId });
    });

    it('PHOTO: name and an unattached photo of this parcel and driver; every wrong proofId is PROOF_INVALID', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const otherParcel = await shipment(admin, me.workerId);
      const theirs = await shipment(admin, other.workerId);
      const photoId = (await upload(me.token, parcel.id, await jpeg()).expect(201)).body.data.proofId;
      const wrongParcel = (await upload(me.token, otherParcel.id, await jpeg()).expect(201)).body.data.proofId;
      const otherDriver = (await upload(other.token, theirs.id, await jpeg()).expect(201)).body.data.proofId;
      const revision = parcel.revision;
      expect((await delivered(me.token, parcel.id, { revision, recipientName: RECIPIENT }).expect(409)).body.code).toBe('PROOF_REQUIRED');
      expect((await delivered(me.token, parcel.id, { revision, proofId: photoId }).expect(409)).body.code).toBe('PROOF_REQUIRED');
      for (const proofId of [wrongParcel, otherDriver, randomUUID()])
        expect((await delivered(me.token, parcel.id, { revision, recipientName: RECIPIENT, proofId }).expect(409)).body.code).toBe('PROOF_INVALID');
      await delivered(me.token, parcel.id, { revision, recipientName: RECIPIENT, proofId: photoId }).expect(200);
      expect((await orm().ProofPhoto.where({ id: photoId }).first())!.attachedAt).not.toBeNull();
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).first()).toMatchObject({ recipientName: RECIPIENT, photoId });
      // An attached photo cannot be used again.
      expect((await delivered(me.token, otherParcel.id, { revision: otherParcel.revision, recipientName: RECIPIENT, proofId: photoId }).expect(409)).body.code).toBe('PROOF_INVALID');
    });

    it('a merchant override wins over the company default', async () => {
      const shop = await merchant(admin);
      await orm().MerchantProofPolicy.create({ merchantId: shop.id, companyId: admin.orgId, policy: 'RECIPIENT_NAME' });
      const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', { merchantId: shop.id });
      expect((await delivered(me.token, parcel.id, { revision: parcel.revision }).expect(409)).body.code).toBe('PROOF_REQUIRED');
      const task = (await request(app.getHttpServer()).get(`/driver/parcels/${parcel.id}`).auth(me.token, { type: 'bearer' }).expect(200)).body.data;
      expect(task.proofRequirement).toBe('RECIPIENT_NAME');
    });

    it('COD with PHOTO: proof and the CASH collection in one delivery; COD rules unchanged', async () => {
      await policy(admin, 'PHOTO');
      const shop = await merchant(admin);
      const parcel = await shipment(admin, me.workerId, 'OUT_FOR_DELIVERY', { merchantId: shop.id, codMinor: 10000n, deliveryFeeMinor: 0n });
      const cod = { amount: '100.00', currency: 'ILS', idempotencyKey: `cod-${randomUUID()}` };
      expect((await delivered(me.token, parcel.id, { revision: parcel.revision }).expect(409)).body.code).toBe('COD_REQUIRED');
      expect((await delivered(me.token, parcel.id, { revision: parcel.revision, ...cod }).expect(409)).body.code).toBe('PROOF_REQUIRED');
      const proofId = (await upload(me.token, parcel.id, await jpeg()).expect(201)).body.data.proofId;
      await delivered(me.token, parcel.id, { revision: parcel.revision, ...cod, recipientName: RECIPIENT, proofId }).expect(200);
      expect(await orm().CodCollection.where({ shipmentId: parcel.id }).all()).toHaveLength(1);
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).first()).toMatchObject({ photoId: proofId });
      // The idempotent replay still replays.
      await delivered(me.token, parcel.id, { revision: parcel.revision, ...cod, recipientName: RECIPIENT, proofId }).expect(200);
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).all()).toHaveLength(1);
    });
  });

  describe('flag and fields', () => {
    it('flag on: proofRequirement on tasks and details only when not NONE; app-config carries the policy', async () => {
      const parcel = await shipment(admin, me.workerId);
      const read = async () => ({
        task: (await request(app.getHttpServer()).get('/driver/tasks').auth(me.token, { type: 'bearer' }).expect(200)).body.data.items.find((t: { parcelId: string }) => t.parcelId === parcel.id),
        detail: (await request(app.getHttpServer()).get(`/driver/parcels/${parcel.id}`).auth(me.token, { type: 'bearer' }).expect(200)).body.data,
        flags: (await request(app.getHttpServer()).get('/driver/app-config').auth(me.token, { type: 'bearer' }).expect(200)).body.data.flags,
      });
      const none = await read();
      expect(none.task).not.toHaveProperty('proofRequirement');
      expect(none.detail).not.toHaveProperty('proofRequirement');
      expect(none.flags.proofOfDeliveryPolicy).toBe('NONE');
      await policy(admin, 'PHOTO');
      const photo = await read();
      expect(photo.task.proofRequirement).toBe('PHOTO');
      expect(photo.detail.proofRequirement).toBe('PHOTO');
      expect(photo.flags.proofOfDeliveryPolicy).toBe('PHOTO');
    });

    it('flag off: no new field anywhere and delivered ignores a PHOTO policy (today\'s behavior)', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const off = (url: string) => request(offApp.getHttpServer()).get(url).auth(me.token, { type: 'bearer' }).expect(200);
      expect((await off(`/driver/parcels/${parcel.id}`)).body.data).not.toHaveProperty('proofRequirement');
      expect((await off('/driver/app-config')).body.data.flags).not.toHaveProperty('proofOfDeliveryPolicy');
      await delivered(me.token, parcel.id, { revision: parcel.revision }, offApp).expect(200);
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).all()).toHaveLength(0);
    });

    it('the driver details show the recorded proof (name and time, never the photo)', async () => {
      await policy(admin, 'RECIPIENT_NAME');
      const parcel = await shipment(admin, me.workerId);
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: RECIPIENT }).expect(200);
      const detail = (await request(app.getHttpServer()).get(`/driver/parcels/${parcel.id}`).auth(me.token, { type: 'bearer' }).expect(200)).body.data;
      expect(detail.deliveryProof).toEqual({ recipientName: RECIPIENT, recordedAt: expect.any(String), photo: false });
    });
  });

  describe('staff access', () => {
    it('details carry proof metadata for COMPANY_ADMIN and OPERATIONS only; the photo streams to them, audited, never cached', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const proofId = (await upload(me.token, parcel.id, await jpeg()).expect(201)).body.data.proofId;
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: RECIPIENT, proofId }).expect(200);
      for (const role of ['COMPANY_ADMIN', 'OPERATIONS'] as const) {
        const bearer = await staff(admin, role);
        const view = (await staffGet(bearer, `/parcels/${parcel.id}`).expect(200)).body.data;
        expect(view.proof, role).toEqual({ recipientName: RECIPIENT, recordedAt: expect.any(String), photo: { takenAt: expect.any(String), byteSize: expect.any(Number) }, purged: false });
        const photo = await staffGet(bearer, `/parcels/${parcel.id}/proof/photo`).buffer(true).parse((res, done) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); }).expect(200);
        expect(photo.headers['content-type'], role).toBe('image/jpeg');
        expect(photo.headers['cache-control'], role).toBe('private, no-store');
        expect(photo.headers['x-content-type-options'], role).toBe('nosniff');
        expect((await sharp(photo.body as Buffer).metadata()).format).toBe('jpeg');
      }
      const audits = await orm().CompanyAccessEvent.where({ companyId: admin.orgId, action: 'PROOF_PHOTO_VIEWED' }).all();
      expect(audits).toHaveLength(2);
      expect(JSON.stringify(audits.map((audit) => audit.details))).not.toContain(RECIPIENT);
      expect(audits[0].details).toMatchObject({ shipmentId: parcel.id });
      for (const role of ['ACCOUNTANT', 'WAREHOUSE'] as const) {
        const bearer = await staff(admin, role);
        expect((await staffGet(bearer, `/parcels/${parcel.id}`).expect(200)).body.data, role).not.toHaveProperty('proof');
        await staffGet(bearer, `/parcels/${parcel.id}/proof/photo`).expect(403);
      }
      await staffGet(await staff(foreignAdmin, 'COMPANY_ADMIN'), `/parcels/${parcel.id}/proof/photo`).expect(404);
      expect((await request(app.getHttpServer()).get(`/parcels/${parcel.id}/proof/photo`).auth(me.token, { type: 'bearer' }).expect(403)).body.code).toBe('DRIVER_ENDPOINT_ONLY');
      expect(await orm().CompanyAccessEvent.where({ companyId: admin.orgId, action: 'PROOF_PHOTO_VIEWED' }).all()).toHaveLength(2);
    });

    it('PATCH /company/settings/proof: COMPANY_ADMIN only, revision-checked, known values only, audited', async () => {
      const save = async (bearer: string, value: unknown, revision?: number) => {
        const current = revision ?? (await orm().Company.where({ id: admin.orgId }).first())!.revision;
        const response = await api().patch('/company/settings/proof').auth(bearer, { type: 'bearer' })
          .set('x-fleetora-company-context', admin.orgId)
          .send({ revision: current, proofOfDeliveryPolicy: value });
        return { expect: (status: number) => { expect(response.status).toBe(status); return response; } };
      };
      const adminToken = await staff(admin, 'COMPANY_ADMIN');
      const saved = (await (await save(adminToken, 'PHOTO')).expect(200)).body.data.company;
      expect(saved.proofOfDeliveryPolicy).toBe('PHOTO');
      expect(await orm().CompanyAccessEvent.where({ companyId: admin.orgId, action: 'COMPANY_PROOF_POLICY_CHANGED' }).all()).toHaveLength(1);
      for (const role of ['OPERATIONS', 'WAREHOUSE', 'ACCOUNTANT'] as const) await (await save(await staff(admin, role), 'NONE')).expect(403);
      for (const value of ['SIGNATURE', 'photo', null, true]) await (await save(adminToken, value)).expect(400);
      await (await save(adminToken, 'NONE', 1)).expect(409);
    });
  });

  describe('retention', () => {
    it('purges files and metadata after the retention days, leaves a tombstone, keeps the delivery, and is idempotent', async () => {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      const proofId = (await upload(me.token, parcel.id, await jpeg()).expect(201)).body.data.proofId;
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: RECIPIENT, proofId }).expect(200);
      const orphan = await shipment(admin, me.workerId);
      await upload(me.token, orphan.id, await jpeg()).expect(201);
      expect(storedFiles()).toHaveLength(2);
      const day = 86_400_000;
      // Day 2: only the unattached photo (older than one day) is removed, without a tombstone.
      const early = await proofs.purge(new Date(Date.now() + 2 * day));
      expect(early).toMatchObject({ photos: 1, proofs: 0 });
      expect(storedFiles()).toHaveLength(1);
      expect(await proofs.purge(new Date(Date.now() + 179 * day))).toMatchObject({ photos: 0, proofs: 0 });
      const late = await proofs.purge(new Date(Date.now() + 181 * day));
      expect(late).toMatchObject({ photos: 1, proofs: 1 });
      expect(storedFiles()).toHaveLength(0);
      expect(await orm().ProofPhoto.where({ id: proofId }).first()).toMatchObject({ storageKey: null, byteSize: null, width: null, height: null, purgedAt: expect.anything() });
      expect(await orm().DeliveryProof.where({ shipmentId: parcel.id }).first()).toMatchObject({ recipientName: null, purgedAt: expect.anything() });
      const history = await orm().ShipmentHistory.where({ shipmentId: parcel.id }).orderBy([(h) => h.sequence.asc()]).all();
      expect(history.at(-1)).toMatchObject({ event: 'PROOF_PURGED', actorId: null, toStatus: 'DELIVERED' });
      expect((await orm().Shipment.where({ id: parcel.id }).first())!.status).toBe('DELIVERED');
      expect(await proofs.purge(new Date(Date.now() + 400 * day))).toMatchObject({ photos: 0, proofs: 0 });
      expect((await orm().ShipmentHistory.where({ shipmentId: parcel.id, event: 'PROOF_PURGED' }).all())).toHaveLength(1);
      const view = (await staffGet(await staff(admin, 'COMPANY_ADMIN'), `/parcels/${parcel.id}`).expect(200)).body.data;
      expect(view.proof).toEqual({ recipientName: null, recordedAt: expect.any(String), photo: null, purged: true });
      await staffGet(await staff(admin, 'COMPANY_ADMIN'), `/parcels/${parcel.id}/proof/photo`).expect(404);
    });
  });

  it('no recipient name, tracking number or photo bytes reach the logs on any of these paths', async () => {
    const calls: string[] = [];
    const capture = (...args: unknown[]) => { calls.push(args.map(String).join(' ')); };
    const spies = [
      vi.spyOn(Logger.prototype, 'log').mockImplementation(capture), vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'error').mockImplementation(capture), vi.spyOn(console, 'log').mockImplementation(capture),
      vi.spyOn(console, 'warn').mockImplementation(capture), vi.spyOn(console, 'error').mockImplementation(capture),
    ];
    try {
      await policy(admin, 'PHOTO');
      const parcel = await shipment(admin, me.workerId);
      await upload(me.token, parcel.id, Buffer.from('not an image'));
      const proofId = (await upload(me.token, parcel.id, await jpeg()).expect(201)).body.data.proofId;
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: 'x' });
      await delivered(me.token, parcel.id, { revision: parcel.revision, recipientName: RECIPIENT, proofId }).expect(200);
      await proofs.purge(new Date(Date.now() + 200 * 86_400_000));
      const text = calls.join('\n');
      expect(text).not.toContain(RECIPIENT);
      expect(text).not.toContain(parcel.trackingNumber!);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
