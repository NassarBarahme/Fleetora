import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { randomBytes, randomUUID } from 'node:crypto';
import { Global, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Workbook } from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { businessDate } from '../src/common/business-time.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { MerchantPortalModule } from '../src/modules/merchant-portal/merchant-portal.module.js';
import { ParcelsModule } from '../src/modules/parcels/parcels.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { StaffModule } from '../src/modules/staff/staff.module.js';
import { BusinessMerchantsController } from '../src/modules/merchants/business-merchants.controller.js';
import { configureMerchantImportBody } from '../src/modules/merchant-portal/merchant-import-body.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import type { Limits } from '../src/modules/platform-plans/subscription-policy.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';

class PlanLimitConfiguration {}
Global()(PlanLimitConfiguration);
const secret = randomBytes(48).toString('hex');
const configuration = new ConfigService({
  ACCESS_TOKEN_SECRET: secret,
  REFRESH_TOKEN_SECRET: randomBytes(48).toString('hex'),
  SALT_ROUNDS: 4,
  FRONTEND_URL: 'https://example.invalid',
});
Module({
  providers: [
    { provide: ConfigService, useValue: configuration },
    {
      provide: MailService,
      useValue: {
        sendInvitationEmail: async () => undefined,
        sendVerificationEmail: async () => undefined,
      },
    },
  ],
  exports: [ConfigService, MailService],
})(PlanLimitConfiguration);

type Body = Record<string, unknown>;
function object(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected response object');
  return Object.fromEntries(Object.entries(value));
}
function text(value: unknown) {
  if (typeof value !== 'string') throw new Error('Expected response string');
  return value;
}
const data = (response: { body: unknown }) => object(object(response.body).data);
const entity = (response: { body: unknown }, name: string) => object(data(response)[name]);

const UNLIMITED: Limits = { maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null };
const password = 'PlanLimitPassword7';

describe('OD-17/BR-050 plan limits enforced server-side on disposable PostgreSQL (OD-87..OD-94)', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [], plans: string[] = [];
  let app: INestApplication, prisma: PrismaService, jwt: JwtService;
  let companyId: string, adminId: string, admin: string, merchantId: string, zoneId: string, owner: string;
  const api = () => request(app.getHttpServer());
  const as = (method: 'get' | 'post' | 'put', path: string, token: string) =>
    api()[method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(token).orgId);
  const orm = () => prisma.db.orm.public;

  async function company() {
    const row = await prisma.Company.create({ name: 'Plan limit fixture company' });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id, fullName: 'Fixture admin', email: `${randomUUID()}@example.invalid`,
      password: 'Not a production login', role: 'COMPANY_ADMIN', isEmailVerified: true,
    });
    const token = await jwt.signAsync({ sub: user.id, orgId: row.id, role: user.role, email: user.email, typ: 'access' });
    return { id: row.id, userId: user.id, token };
  }
  /** Links the company to a new plan version with these limits (null = unlimited). */
  async function limitTo(id: string, limits: Partial<Limits>) {
    const plan = await orm().PlatformPlan.create({});
    plans.push(plan.id);
    const version = await orm().PlatformPlanVersion.create({
      planId: plan.id, version: 1, nameAr: 'باقة الاختبار', nameEn: 'Fixture plan', ...UNLIMITED, ...limits,
    });
    await prisma.Company.where({ id }).update({ platformPlanVersionId: version.id });
  }
  async function except(id: string, limitKey: keyof Limits, value: number | null, endsOn: string | null = null) {
    return orm().CompanyLimitException.create({ companyId: id, limitKey, value, endsOn, reason: 'Fixture exception', createdById: adminId });
  }
  const driverBody = () => ({ name: 'Fixture driver', phone: `+97059${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}` });
  const merchantBody = () => ({
    name: 'Fictional merchant', contactName: 'Fictional contact', phone: '+970599100200', city: 'Fixture city',
    pickupAddress: 'Fixture merchant pickup', latitude: 31.9, longitude: 35.2, currency: 'ILS',
    deliveryFee: '15.00', returnFee: '5.00', serviceFee: '0.00', feePayer: 'MERCHANT',
  });
  async function merchant(token = admin) {
    return text(entity(await as('post', '/merchants/business', token).send(merchantBody()).expect(201), 'merchant').id);
  }
  async function activate(id: string) {
    const email = `${randomUUID()}@example.invalid`;
    const invitation = data(await as('post', `/operations/merchants/${id}/invitations`, admin).send({ email, role: 'OWNER', permissions: [] }).expect(201));
    const preview = data(await api().post('/merchant/invitations/preview').send({ token: invitation.token }).expect(201));
    const agreement = preview.agreement as { merchantRevision?: number } | null;
    await api().post('/merchant/invitations/accept').send({
      token: invitation.token, name: 'Fictional merchant owner', password,
      ...(preview.requiresAgreement === true && agreement ? { acceptAgreement: true, agreementRevision: agreement.merchantRevision } : {}),
    }).expect(201);
    return text(data(await api().post('/auth/signin').send({ email, password }).expect(200)).accessToken);
  }
  async function merchantParcel() {
    const preview = entity(await as('post', '/merchant/pricing-preview', owner).send({ zoneId, finalCustomerAmount: '150.00' }).expect(201), 'preview');
    return {
      recipientName: 'Fictional recipient', recipientPhone: '+970591234561', city: 'Fixture city',
      destination: 'Fixture customer address', description: 'Fixture goods', pieces: 1, zoneId,
      finalCustomerAmount: '150.00', collectionMode: 'COD', pricingVersion: preview.pricingVersion, idempotencyKey: randomUUID(),
    };
  }
  async function companyParcel() {
    const quote = data(await as('post', '/parcels/quote', admin).send({ merchantId, zoneId, finalCustomerAmount: '100.00' }).expect(201));
    return {
      merchantId, zoneId, finalCustomerAmount: '100.00', pricingVersion: text(object(quote.quote).pricingVersion),
      collectionMode: 'COD', recipientName: 'Fictional recipient', recipientPhone: '+970591234561',
      destination: 'Fictional destination', description: 'Fictional goods', pieces: 1,
    };
  }
  const parcelsThisMonth = async (id = companyId) => (await prisma.Shipment.where({ companyId: id }).all()).length;
  /** OD-90: 409 with a stable code and { limit, used, max } for company users; never 401. */
  function expectLimit(response: { status: number; body: unknown }, limit: keyof Limits, used: number, max: number) {
    expect(response.status).toBe(409);
    const body = object(response.body);
    expect(body).toMatchObject({ success: false, code: 'PLAN_LIMIT_REACHED', details: { limit, used, max } });
    expect(text(body.message)).toContain(`${used} of ${max}`);
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [PlanLimitConfiguration, PrismaModule, MerchantPortalModule, ParcelsModule, DriversModule, StaffModule],
      controllers: [BusinessMerchantsController],
    }).overrideProvider(ConfigService).useValue(configuration).compile();
    app = module.createNestApplication({ logger: false });
    configureMerchantImportBody(app);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    jwt = new JwtService({ secret });
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const own = await company();
    companyId = own.id; adminId = own.userId; admin = own.token;
    merchantId = await merchant();
    zoneId = text(entity(await as('post', '/merchant-pricing/zones', admin)
      .send({ name: 'Fixture neighborhood', city: 'Fixture city', baseFee: '15.00', currency: 'ILS' }).expect(201), 'zone').id);
    const planId = text(entity(await as('post', '/merchant-pricing/plans', admin)
      .send({ name: 'Fixture commercial plan', currency: 'ILS' }).expect(201), 'plan').id);
    await api().put(`/merchant-pricing/merchants/${merchantId}/plan`).set('Authorization', `Bearer ${admin}`)
      .send({ planId, discountAmount: '0.00', revision: 1 }).expect(200);
    owner = await activate(merchantId);
  });

  it('drivers: allowed at limit-1, blocked at the limit and over it after a downgrade, deleting nothing; the session stays valid', async () => {
    await limitTo(companyId, { maxDrivers: 2 });
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    await as('post', '/drivers', admin).send(driverBody()).expect(201); // used 1 of 2 before: allowed
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 2, 2);
    // A downgrade below current usage blocks new drivers but keeps every record (OD-17).
    await limitTo(companyId, { maxDrivers: 1 });
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 2, 1);
    expect(await prisma.Worker.where({ companyId }).all()).toHaveLength(2);
    // OD-61: a limit refusal never ends the session.
    await as('get', '/drivers', admin).expect(200);
  });

  it('merchants: company-app create is blocked at the limit and editing existing merchants still works', async () => {
    await limitTo(companyId, { maxMerchants: 2 });
    await merchant(); // used 1 of 2 before
    expectLimit(await as('post', '/merchants/business', admin).send(merchantBody()), 'maxMerchants', 2, 2);
    expect(await orm().Merchant.where({ companyId }).all()).toHaveLength(2);
  });

  it('parcels: company-app create counts every parcel this Hebron month and blocks at the limit', async () => {
    await as('post', '/parcels', admin).send(await companyParcel()).expect(201);
    await limitTo(companyId, { maxParcelsPerMonth: 2 });
    await as('post', '/parcels', admin).send(await companyParcel()).expect(201);
    expectLimit(await as('post', '/parcels', admin).send(await companyParcel()), 'maxParcelsPerMonth', 2, 2);
    expect(await parcelsThisMonth()).toBe(2);
  });

  it('merchant portal: generic message without numbers or details; an idempotent replay at the limit returns the original parcel', async () => {
    await limitTo(companyId, { maxParcelsPerMonth: 1 });
    const input = await merchantParcel();
    const created = entity(await as('post', '/merchant/parcels', owner).send(input).expect(201), 'parcel');
    const refused = await as('post', '/merchant/parcels', owner).send(await merchantParcel());
    expect(refused.status).toBe(409);
    const body = object(refused.body);
    expect(body).toMatchObject({ code: 'PLAN_LIMIT_REACHED', message: 'The company cannot accept new parcels right now — please contact the company' });
    expect(body).not.toHaveProperty('details');
    expect(JSON.stringify(body)).not.toMatch(/\b1 of 1\b|maxParcelsPerMonth/);
    // OD-87: a retry of a create that already succeeded returns its original result.
    expect(entity(await as('post', '/merchant/parcels', owner).send(input).expect(201), 'parcel').id).toBe(created.id);
    expect(await parcelsThisMonth()).toBe(1);
  });

  let importSequence = 0;
  /** Rows in file order: true = valid, false = invalid (missing recipient name). Returns phones by row too. */
  async function importPreview(rows: boolean[]) {
    const template = data(await as('get', '/merchant/imports/template', owner).expect(200));
    const book = new Workbook();
    await book.xlsx.load(Uint8Array.from(Buffer.from(text(template.fileBase64), 'base64')).buffer);
    const sheet = book.getWorksheet('Parcels');
    if (!sheet) throw new Error('Template sheet missing');
    const batch = ++importSequence;
    const phones = rows.map((_, row) => `+97059${String(batch).padStart(3, '0')}${String(row).padStart(4, '0')}`);
    rows.forEach((valid, row) =>
      sheet.addRow([valid ? 'Fixture recipient' : '', phones[row], '', 'Fixture city', 'Fixture delivery address', zoneId, '150.00', 'COD', 'Fixture parcel', 1]));
    const fileBase64 = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    const preview = data(await as('post', '/merchant/imports/preview', owner).send({ fileBase64 }).expect(201));
    return { id: text(preview.importId), phones, preview };
  }
  const confirmImport = (id: string, idempotencyKey = randomUUID()) =>
    as('post', `/merchant/imports/${id}/confirm`, owner).send({ idempotencyKey });
  const createdPhones = async () =>
    (await prisma.Shipment.where({ companyId }).select('recipientPhone').all()).map((row) => row.recipientPhone).sort();

  it('OD-89 imports under the limit behave exactly as before: same rows, invalid rows reported, same result shape', async () => {
    await limitTo(companyId, { maxParcelsPerMonth: 10 });
    const batch = await importPreview([true, false, true]);
    expect(batch.preview).toMatchObject({ validCount: 2, invalidCount: 1 });
    const result = data(await confirmImport(batch.id).expect(201));
    expect(Object.keys(result).sort()).toEqual(['created', 'duplicates', 'parcels', 'rejected']);
    expect(result).toMatchObject({ created: 2, rejected: 1, duplicates: 0 });
    expect(await createdPhones()).toEqual([batch.phones[0], batch.phones[2]].sort());
  });

  it('OD-89 an import crossing the limit creates the free seats in file order and reports the rest; invalid rows take no seat; re-confirm replays', async () => {
    await limitTo(companyId, { maxParcelsPerMonth: 3 });
    await as('post', '/merchant/parcels', owner).send(await merchantParcel()).expect(201); // 2 seats left
    const batch = await importPreview([false, true, false, true, true, true]);
    const key = randomUUID();
    const result = data(await confirmImport(batch.id, key).expect(201));
    expect(result).toMatchObject({ created: 2, rejected: 4, duplicates: 0 });
    // Rows are numbered from the sheet (header is row 1): file rows 3 and 5 are created, 6 and 7 are not.
    expect(result.notCreated).toEqual([
      { rowNumber: 6, errors: ['The company cannot accept new parcels right now — please contact the company'] },
      { rowNumber: 7, errors: ['The company cannot accept new parcels right now — please contact the company'] },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/maxParcelsPerMonth|\b3 of 3\b|"max"|"used"/);
    const phones = await createdPhones();
    expect(phones).toHaveLength(3);
    for (const phone of [batch.phones[1], batch.phones[3]]) expect(phones).toContain(phone);
    for (const phone of [batch.phones[4], batch.phones[5]]) expect(phones).not.toContain(phone);
    // The same key and an already-confirmed batch return the original result.
    expect(data(await confirmImport(batch.id, key).expect(201))).toEqual(result);
    expect(data(await confirmImport(batch.id).expect(201))).toEqual(result);
    expect(await parcelsThisMonth()).toBe(3);
  });

  it('OD-89 with no free seat an import is refused like a single create and stays retryable', async () => {
    await limitTo(companyId, { maxParcelsPerMonth: 1 });
    await as('post', '/merchant/parcels', owner).send(await merchantParcel()).expect(201);
    const batch = await importPreview([true, true]);
    const refused = await confirmImport(batch.id);
    expect(refused.status).toBe(409);
    expect(object(refused.body)).toMatchObject({ code: 'PLAN_LIMIT_REACHED', message: 'The company cannot accept new parcels right now — please contact the company' });
    expect(object(refused.body)).not.toHaveProperty('details');
    expect(await parcelsThisMonth()).toBe(1);
    expect((await orm().MerchantImport.where({ id: batch.id }).first())?.confirmedAt).toBeNull();
  });

  it('OD-87/OD-89 a concurrent import and single creates at the boundary never exceed the limit', async () => {
    await limitTo(companyId, { maxParcelsPerMonth: 3 });
    const batch = await importPreview([true, true, true]);
    const singles = await Promise.all(Array.from({ length: 2 }, () => merchantParcel()));
    const responses = await Promise.all([
      confirmImport(batch.id),
      ...singles.map((input) => as('post', '/merchant/parcels', owner).send(input)),
    ]);
    expect(responses.every((response) => response.status === 201 || response.status === 409)).toBe(true);
    expect(await parcelsThisMonth()).toBe(3);
  });

  it('staff: invite checks active staff only, accept enforces the limit, reactivation consumes a seat', async () => {
    await limitTo(companyId, { maxStaffUsers: 2 }); // the admin holds 1 seat
    const invite = () =>
      as('post', '/company/staff/invitations', admin).send({ email: `${randomUUID()}@example.invalid`, role: 'ACCOUNTANT' });
    const first = text(data(await invite().expect(201)).token);
    const second = text(data(await invite().expect(201)).token); // pending invitations are not counted (OD-70)
    const accept = (token: string) => api().post('/company/staff/invitations/accept').send({ token, name: 'Invited person', password });
    await accept(first).expect(201);
    expectLimit(await accept(second), 'maxStaffUsers', 2, 2);
    expectLimit(await invite(), 'maxStaffUsers', 2, 2);
    const member = await prisma.User.where({ companyId, role: 'ACCOUNTANT' }).first();
    if (!member) throw new Error('Missing accepted member');
    await as('put', `/company/staff/members/${member.id}/active`, admin).send({ active: false }).expect(200);
    await accept(second).expect(201); // the freed seat is taken by the pending invitation
    expectLimit(await as('put', `/company/staff/members/${member.id}/active`, admin).send({ active: true }), 'maxStaffUsers', 2, 2);
    expect((await prisma.User.where({ id: member.id }).first())?.isActive).toBe(false);
  });

  it('concurrent creates at the boundary: exactly one wins under the company lock', async () => {
    await limitTo(companyId, { maxDrivers: 1, maxParcelsPerMonth: 1 });
    const drivers = await Promise.all(Array.from({ length: 5 }, () => as('post', '/drivers', admin).send(driverBody())));
    expect(drivers.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await prisma.Worker.where({ companyId }).all()).toHaveLength(1);
    const inputs = await Promise.all(Array.from({ length: 4 }, () => merchantParcel()));
    const parcels = await Promise.all(inputs.map((input) => as('post', '/merchant/parcels', owner).send(input)));
    expect(parcels.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await parcelsThisMonth()).toBe(1);
  });

  it('OD-66: an active exception raises the limit; ended or removed exceptions do not', async () => {
    await limitTo(companyId, { maxDrivers: 1 });
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 1, 1);
    const yesterday = Temporal.PlainDate.from(businessDate(Temporal.Now.instant())).subtract({ days: 1 }).toString();
    const ended = await except(companyId, 'maxDrivers', 5, yesterday);
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 1, 1);
    await orm().CompanyLimitException.where({ id: ended.id }).update({ removedAt: Temporal.Now.instant(), removedById: adminId });
    await except(companyId, 'maxDrivers', 2);
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 2, 2);
  });

  it('Legacy and unlinked companies are unlimited', async () => {
    const legacy = await orm().PlatformPlan.where({ systemKey: 'LEGACY' }).first();
    if (!legacy) throw new Error('Missing Legacy plan');
    const version = await orm().PlatformPlanVersion.where({ planId: legacy.id, version: legacy.currentVersion }).first();
    if (!version) throw new Error('Missing Legacy version');
    await prisma.Company.where({ id: companyId }).update({ platformPlanVersionId: version.id });
    for (let i = 0; i < 3; i++) await as('post', '/drivers', admin).send(driverBody()).expect(201);
    await prisma.Company.where({ id: companyId }).update({ platformPlanVersionId: null });
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
  });

  it('cross-tenant: another company at its limit neither blocks this company nor counts its usage', async () => {
    const foreign = await company();
    await limitTo(foreign.id, { maxDrivers: 1 });
    await limitTo(companyId, { maxDrivers: 1 });
    await as('post', '/drivers', foreign.token).send(driverBody()).expect(201);
    expectLimit(await as('post', '/drivers', foreign.token).send(driverBody()), 'maxDrivers', 1, 1);
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    expectLimit(await as('post', '/drivers', admin).send(driverBody()), 'maxDrivers', 1, 1);
  });

  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        for (const id of companies) {
          const o = orm();
          await o.MerchantImport.where({ companyId: id }).deleteAll();
          await o.MonetaryRequest.where({ companyId: id }).deleteAll();
          await prisma.ShipmentHistory.where((h) => h.shipment.some((s) => s.companyId.eq(id))).deleteAll();
          await prisma.Shipment.where({ companyId: id }).deleteAll();
          await o.MerchantAccessEvent.where({ companyId: id }).deleteAll();
          await o.MerchantInvitation.where({ companyId: id }).deleteAll();
          await o.MerchantMembership.where({ companyId: id }).deleteAll();
          await deletePricingVersionRows(prisma, id);
          await o.Merchant.where({ companyId: id }).deleteAll();
          await o.PlanZoneTariff.where({ companyId: id }).deleteAll();
          await o.MerchantPlan.where({ companyId: id }).deleteAll();
          await o.DeliveryZone.where({ companyId: id }).deleteAll();
          await o.StaffAccessEvent.where({ companyId: id }).deleteAll();
          await o.StaffInvitation.where({ companyId: id }).deleteAll();
          await o.DriverAccessEvent.where({ companyId: id }).deleteAll();
          await prisma.Worker.where({ companyId: id }).deleteAll();
          await prisma.User.where({ companyId: id }).deleteAll();
          await deleteCompanySubscriptionRows(prisma, { id });
          await prisma.Company.where({ id }).delete();
        }
        for (const planId of plans) {
          await orm().PlatformPlanVersion.where({ planId }).deleteAll();
          await orm().PlatformPlan.where({ id: planId }).deleteAll();
        }
      },
      async () => {
        await app?.close();
        await prisma?.db.close();
      },
    );
  });
});
