import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { randomBytes, randomUUID } from 'node:crypto';
import { Global, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Workbook } from 'exceljs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { businessDate } from '../src/common/business-time.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { MerchantPortalModule } from '../src/modules/merchant-portal/merchant-portal.module.js';
import { ParcelsModule } from '../src/modules/parcels/parcels.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { StaffModule } from '../src/modules/staff/staff.module.js';
import { FleetModule } from '../src/modules/fleet/fleet.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { OnboardingModule } from '../src/modules/onboarding/onboarding.module.js';
import { BusinessMerchantsController } from '../src/modules/merchants/business-merchants.controller.js';
import { configureMerchantImportBody } from '../src/modules/merchant-portal/merchant-import-body.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { lockedFleetWrite } from '../src/modules/vehicles/vehicles.repository.js';
import { FleetRepository } from '../src/modules/fleet/fleet.repository.js';
import { MerchantAccessRepository } from '../src/modules/merchant-access/merchant-access.repository.js';
import { MerchantPortalStore } from '../src/modules/merchant-portal/merchant-portal.store.js';
import { CompaniesRepository } from '../src/modules/companies/companies.repository.js';
import { CompanyProfileDto } from '../src/modules/companies/companies.dto.js';
import {
  COMPANY_OPERATIONS,
  MERCHANT_READ_ONLY_MESSAGE,
  SUBSCRIPTION_READ_ONLY,
  type CompanyOperation,
  enterCompany,
  readOnlyAllows,
} from '../src/modules/companies/company-access.gate.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import type { HeadquartersInput } from '../src/modules/fleet/fleet.dto.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';

class ReadOnlyConfiguration {}
Global()(ReadOnlyConfiguration);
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
    { provide: MailService, useValue: { sendInvitationEmail: async () => undefined, sendVerificationEmail: async () => undefined } },
  ],
  exports: [ConfigService, MailService],
})(ReadOnlyConfiguration);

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
const password = 'ReadOnlyPassword7';
const today = () => businessDate(Temporal.Now.instant());
const shift = (days: number) => Temporal.PlainDate.from(today()).add({ days }).toString();

describe('OD-17 subscription expiry → grace → read-only, enforced by the gate (OD-95..OD-98)', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [], plans: string[] = [];
  let app: INestApplication, prisma: PrismaService, jwt: JwtService;
  let companyId: string, admin: string, merchantId: string, zoneId: string, owner: string;
  let planVersionId: string;
  const api = () => request(app.getHttpServer());
  const as = (method: 'get' | 'post' | 'put' | 'patch', path: string, token: string) =>
    api()[method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(token).orgId);
  const orm = () => prisma.db.orm.public;
  const actorOf = (token: string) => jwt.decode<TokenPayload>(token);

  async function company() {
    const row = await prisma.Company.create({ name: 'Read-only fixture company' });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id, fullName: 'Fixture admin', email: `${randomUUID()}@example.invalid`,
      password: 'Not a production login', role: 'COMPANY_ADMIN', isEmailVerified: true,
    });
    const token = await jwt.signAsync({ sub: user.id, orgId: row.id, role: user.role, email: user.email, typ: 'access' });
    return { id: row.id, userId: user.id, token };
  }
  /** OD-62: a new current assignment ending on `endsOn` (null = no end), as the platform would record it. */
  async function subscribe(id: string, endsOn: string | null) {
    const last = await orm().CompanyPlanAssignment.where({ companyId: id }).orderBy((a) => a.sequence.desc()).first();
    const startsOn = endsOn && endsOn < today() ? Temporal.PlainDate.from(endsOn).subtract({ days: 30 }).toString() : today();
    await orm().CompanyPlanAssignment.create({
      companyId: id, sequence: (last?.sequence ?? 0) + 1, planVersionId, previousVersionId: last?.planVersionId ?? null,
      startsOn, endsOn, reason: 'Fixture subscription', actorId: null,
    });
    await prisma.Company.where({ id }).update({ platformPlanVersionId: planVersionId });
  }
  const readOnly = (id = companyId) => subscribe(id, shift(-30)); // default 7 grace days long over
  const inGrace = (id = companyId) => subscribe(id, shift(-2));
  async function setGraceDays(graceDays: number) {
    const existing = await orm().PlatformSetting.where({ id: 'PLATFORM' }).first();
    if (existing) await orm().PlatformSetting.where({ id: 'PLATFORM' }).update({ graceDays, revision: existing.revision + 1 });
    else await orm().PlatformSetting.create({ id: 'PLATFORM', graceDays, revision: 1 });
  }

  const merchantBody = () => ({
    name: 'Fictional merchant', contactName: 'Fictional contact', phone: '+970599100200', city: 'Fixture city',
    pickupAddress: 'Fixture merchant pickup', latitude: 31.9, longitude: 35.2, currency: 'ILS',
    deliveryFee: '15.00', returnFee: '5.00', serviceFee: '0.00', feePayer: 'MERCHANT',
  });
  const driverBody = () => ({ name: 'Fixture driver', phone: `+97059${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}` });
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
  /** OD-98: 409 + stable code; company users get the dates, never a sign-out status. */
  function expectReadOnly(response: { status: number; body: unknown }, audience: 'company' | 'merchant' = 'company') {
    expect(response.status).toBe(409);
    const body = object(response.body);
    expect(body.code).toBe(SUBSCRIPTION_READ_ONLY);
    if (audience === 'merchant') {
      expect(body.message).toBe(MERCHANT_READ_ONLY_MESSAGE);
      expect(body).not.toHaveProperty('details');
      // The filter's own response timestamp is not plan data.
      const visible = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'timestamp'));
      expect(JSON.stringify(visible)).not.toMatch(/\d{4}-\d{2}-\d{2}|plan|endedOn|readOnlySince/i);
    } else {
      expect(body.details).toEqual({ endedOn: shift(-30), readOnlySince: shift(-22) });
      expect(text(body.message)).toContain('read-only');
    }
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [ReadOnlyConfiguration, PrismaModule, MerchantPortalModule, ParcelsModule, DriversModule, StaffModule, FleetModule, CompaniesModule, OnboardingModule],
      controllers: [BusinessMerchantsController],
    }).overrideProvider(ConfigService).useValue(configuration).compile();
    app = module.createNestApplication({ logger: false });
    configureMerchantImportBody(app);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    jwt = new JwtService({ secret });
    const plan = await orm().PlatformPlan.create({});
    plans.push(plan.id);
    planVersionId = (await orm().PlatformPlanVersion.create({
      planId: plan.id, version: 1, nameAr: 'باقة الاختبار', nameEn: 'Fixture plan',
      maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null,
    })).id;
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const own = await company();
    companyId = own.id; admin = own.token;
    merchantId = text(entity(await as('post', '/merchants/business', admin).send(merchantBody()).expect(201), 'merchant').id);
    zoneId = text(entity(await as('post', '/merchant-pricing/zones', admin)
      .send({ name: 'Fixture neighborhood', city: 'Fixture city', baseFee: '15.00', currency: 'ILS' }).expect(201), 'zone').id);
    const pricingPlanId = text(entity(await as('post', '/merchant-pricing/plans', admin)
      .send({ name: 'Fixture commercial plan', currency: 'ILS' }).expect(201), 'plan').id);
    await api().put(`/merchant-pricing/merchants/${merchantId}/plan`).set('Authorization', `Bearer ${admin}`)
      .send({ planId: pricingPlanId, discountAmount: '0.00', revision: 1 }).expect(200);
    owner = await activate(merchantId);
  });
  afterEach(async () => {
    await orm().PlatformSetting.where({ id: 'PLATFORM' }).deleteAll();
  });

  /** Every gate entry point, each called with every operation; the effect runs only when allowed. */
  function entryPoints(): [string, (op: CompanyOperation) => Promise<unknown>][] {
    const effect = async () => 'ran';
    return [
      ['enterCompany', (op) => prisma.db.transaction(async (tx) => {
        const gate = await enterCompany(prisma, tx, companyId, op, { tokenVersion: 0 });
        return gate.decision.allowed ? effect() : 'denied';
      })],
      ['ParcelStore.write', (op) => app.get(ParcelStore).write(actorOf(admin), 'manageParcels', op, effect)],
      ['lockedFleetWrite', (op) => lockedFleetWrite(prisma, actorOf(admin), op, effect, 'manageVehicles')],
      ['FleetRepository.admin', (op) => app.get(FleetRepository).admin(actorOf(admin), op, effect)],
      ['MerchantAccessRepository.transaction', (op) => app.get(MerchantAccessRepository).transaction(companyId, op, effect)],
      ['MerchantPortalStore.write', (op) => app.get(MerchantPortalStore).write(actorOf(owner), undefined, op, effect)],
    ];
  }

  it('OD-97: in READ_ONLY every entry point runs exactly the allowed operations and refuses the rest with 409', async () => {
    await readOnly();
    for (const [name, call] of entryPoints()) {
      for (const op of COMPANY_OPERATIONS) {
        const outcome = await call(op).then(
          (value) => ({ value }),
          (error: { status?: number; response?: Body }) => ({ status: error.status, code: error.response?.code }),
        );
        if (readOnlyAllows(op)) expect(outcome, `${name} ${op}`).toEqual({ value: 'ran' });
        else expect(outcome, `${name} ${op}`).toEqual({ status: 409, code: SUBSCRIPTION_READ_ONLY });
      }
    }
  });

  it('OD-95: ACTIVE, GRACE and no end date (Legacy) run every operation', async () => {
    for (const setup of [() => subscribe(companyId, shift(10)), () => inGrace(), () => subscribe(companyId, null)]) {
      await setup();
      for (const [name, call] of entryPoints())
        for (const op of COMPANY_OPERATIONS) expect(await call(op), `${name} ${op}`).toBe('ran');
    }
  });

  it('OD-98: company creations are refused with the dates; reads keep working and the session stays valid', async () => {
    const parcel = await companyParcel();
    await readOnly();
    expectReadOnly(await as('post', '/parcels', admin).send(parcel));
    expectReadOnly(await as('post', '/drivers', admin).send(driverBody()));
    expectReadOnly(await as('post', '/merchants/business', admin).send(merchantBody()));
    expectReadOnly(await as('post', '/company/staff/invitations', admin).send({ email: `${randomUUID()}@example.invalid`, role: 'ACCOUNTANT' }));
    expectReadOnly(await as('post', `/operations/merchants/${merchantId}/invitations`, admin).send({ email: `${randomUUID()}@example.invalid`, role: 'EMPLOYEE', permissions: [] }));
    expectReadOnly(await as('post', '/merchant-pricing/zones', admin).send({ name: 'Another neighborhood', city: 'Fixture city', baseFee: '15.00', currency: 'ILS' }));
    // OD-61: a READ_ONLY refusal never ends the session; reads continue.
    await as('get', '/drivers', admin).expect(200);
    await as('get', '/parcels', admin).expect(200);
    await as('get', '/company/staff', admin).expect(200);
    expect(await prisma.Shipment.where({ companyId }).all()).toHaveLength(0);
  });

  it('OD-97: profile and headquarters edits are refused', async () => {
    await readOnly();
    await prisma.Company.where({ id: companyId }).update({ revision: 1 });
    const row = await prisma.Company.where({ id: companyId }).first();
    if (!row) throw new Error('Missing company');
    const profile = await app.get(CompaniesRepository)
      .save(actorOf(admin), Object.assign(new CompanyProfileDto(), { name: 'Renamed company', currency: 'ILS', adminName: 'Fixture admin', adminEmail: 'admin@example.invalid', revision: row.revision }), false)
      .then(() => null, (error: { status?: number; response?: Body }) => error);
    expect(profile).toMatchObject({ status: 409, response: { code: SUBSCRIPTION_READ_ONLY } });
    const headquarters: HeadquartersInput = { latitude: 31.9, longitude: 35.2, expectedRevision: 0 };
    const hq = await app.get(FleetRepository).saveHeadquarters(actorOf(admin), headquarters)
      .then(() => null, (error: { status?: number; response?: Body }) => error);
    expect(hq).toMatchObject({ status: 409, response: { code: SUBSCRIPTION_READ_ONLY } });
    expect((await prisma.Company.where({ id: companyId }).first())?.name).toBe('Read-only fixture company');
  });

  it('OD-98/OD-91: merchant users get the generic message for new parcels and imports', async () => {
    const input = await merchantParcel();
    const template = data(await as('get', '/merchant/imports/template', owner).expect(200));
    const book = new Workbook();
    await book.xlsx.load(Uint8Array.from(Buffer.from(text(template.fileBase64), 'base64')).buffer);
    book.getWorksheet('Parcels')?.addRow(['Fixture recipient', '+970591234561', '', 'Fixture city', 'Fixture delivery address', zoneId, '150.00', 'COD', 'Fixture parcel', 1]);
    const fileBase64 = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
    await readOnly();
    expectReadOnly(await as('post', '/merchant/parcels', owner).send(input), 'merchant');
    expectReadOnly(await as('post', '/merchant/imports/preview', owner).send({ fileBase64 }), 'merchant');
    expect(await orm().MerchantImport.where({ companyId }).all()).toHaveLength(0);
    await as('get', '/merchant/parcels', owner).expect(200);
  });

  it('OD-17: in-flight work continues — merchant cancel, finance adjustment, staff deactivation, onboarding dismissal', async () => {
    const parcel = entity(await as('post', '/merchant/parcels', owner).send(await merchantParcel()).expect(201), 'parcel');
    const member = await prisma.User.create({
      companyId, fullName: 'Fixture accountant', email: `${randomUUID()}@example.invalid`,
      password: 'Not a production login', role: 'ACCOUNTANT', isEmailVerified: true,
    });
    await readOnly();
    const cancelled = await as('post', `/merchant/parcels/${text(parcel.id)}/cancel`, owner).send({ revision: parcel.revision, reason: 'Customer changed mind' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBeLessThan(300);
    const adjusted = await as('post', '/financial/adjustments', admin).send({ merchantId, amount: '5.00', reason: 'Fixture correction', idempotencyKey: randomUUID() });
    expect(adjusted.status, JSON.stringify(adjusted.body)).toBeLessThan(300);
    await as('put', `/company/staff/members/${member.id}/active`, admin).send({ active: false }).expect(200);
    expectReadOnly(await as('put', `/company/staff/members/${member.id}/active`, admin).send({ active: true }));
    const dismissed = await as('post', '/dashboard/onboarding/dismiss', admin);
    expect(dismissed.status).toBeLessThan(300);
  });

  it('OD-97: a staff invitation issued before expiry cannot be accepted in READ_ONLY', async () => {
    const token = text(data(await as('post', '/company/staff/invitations', admin)
      .send({ email: `${randomUUID()}@example.invalid`, role: 'ACCOUNTANT' }).expect(201)).token);
    await readOnly();
    expectReadOnly(await api().post('/company/staff/invitations/accept').send({ token, name: 'Invited person', password }));
    expect(await prisma.User.where({ companyId, role: 'ACCOUNTANT' }).all()).toHaveLength(0);
  });

  it('OD-95: reassigning or extending the plan restores ACTIVE on the next request', async () => {
    await readOnly();
    expectReadOnly(await as('post', '/drivers', admin).send(driverBody()));
    await subscribe(companyId, shift(30));
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    await readOnly();
    await subscribe(companyId, null); // e.g. reassigned to Legacy
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
  });

  it('OD-95/OD-96: the grace length setting applies immediately', async () => {
    await subscribe(companyId, shift(-10)); // default 7 days: read-only since 2 days
    expect((await as('post', '/drivers', admin).send(driverBody())).status).toBe(409);
    await setGraceDays(14); // the same company is back in GRACE
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
    await setGraceDays(0); // no grace: read-only the day after the end date
    const refused = await as('post', '/drivers', admin).send(driverBody());
    expect(refused.status).toBe(409);
    expect(object(refused.body).details).toEqual({ endedOn: shift(-10), readOnlySince: shift(-9) });
  });

  it('cross-tenant: a READ_ONLY company does not affect another company', async () => {
    const foreign = await company();
    await readOnly(foreign.id);
    expect((await api().post('/drivers').set('Authorization', `Bearer ${foreign.token}`).set('x-fleetora-company-context', foreign.id).send(driverBody())).status).toBe(409);
    await as('post', '/drivers', admin).send(driverBody()).expect(201);
  });

  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        await orm().PlatformSetting.where({ id: 'PLATFORM' }).deleteAll();
        for (const id of companies) {
          const o = orm();
          await o.OnboardingDismissal.where({ companyId: id }).deleteAll();
          await o.CompanyAccessEvent.where({ companyId: id }).deleteAll();
          await o.MerchantLedgerEntry.where({ companyId: id }).deleteAll();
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
