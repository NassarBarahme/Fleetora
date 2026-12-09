import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { randomBytes, randomUUID } from 'node:crypto';
import { Global, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { businessDate } from '../src/common/business-time.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { PlatformModule } from '../src/modules/platform/platform.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { DriversModule } from '../src/modules/drivers/drivers.module.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { HttpExceptionFilter } from '../src/common/exceptions-filter/http-exception.filter.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

class SettingsConfiguration {}
Global()(SettingsConfiguration);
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
})(SettingsConfiguration);

type Body = Record<string, unknown>;
function object(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected response object');
  return Object.fromEntries(Object.entries(value));
}
const data = (response: { body: unknown }) => object(object(response.body).data);

describe('OD-211..OD-218 company settings on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [], plans: string[] = [];
  let app: INestApplication, prisma: PrismaService, jwt: JwtService;
  const api = () => request(app.getHttpServer());
  const orm = () => prisma.db.orm.public;
  const as = (method: 'get' | 'patch' | 'put' | 'delete', path: string, token: string) =>
    api()[method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('x-fleetora-company-context', jwt.decode<{ orgId: string }>(token).orgId);

  async function company(role: 'COMPANY_ADMIN' | 'ACCOUNTANT' | 'OPERATIONS' = 'COMPANY_ADMIN', name = 'Settings fixture company') {
    const row = await prisma.Company.create({ name });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id, fullName: 'Fixture person', email: `${randomUUID()}@example.invalid`,
      password: 'Not a production login', role, isEmailVerified: true,
    });
    const token = await jwt.signAsync({ sub: user.id, orgId: row.id, role: user.role, email: user.email, typ: 'access' });
    return { id: row.id, userId: user.id, token };
  }
  /** A member of an existing company with another role. */
  async function member(companyId: string, role: 'ACCOUNTANT' | 'OPERATIONS') {
    const user = await prisma.User.create({
      companyId, fullName: 'Fixture member', email: `${randomUUID()}@example.invalid`,
      password: 'Not a production login', role, isEmailVerified: true,
    });
    return jwt.signAsync({ sub: user.id, orgId: companyId, role: user.role, email: user.email, typ: 'access' });
  }
  async function limitTo(id: string, limits: Partial<Record<'maxDrivers' | 'maxStaffUsers' | 'maxMerchants' | 'maxParcelsPerMonth', number | null>>) {
    const plan = await orm().PlatformPlan.create({});
    plans.push(plan.id);
    const version = await orm().PlatformPlanVersion.create({
      planId: plan.id, version: 1, nameAr: 'باقة الاختبار', nameEn: 'Fixture plan',
      maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null, ...limits,
    });
    await prisma.Company.where({ id }).update({ platformPlanVersionId: version.id });
    return version.id;
  }
  const shift = (days: number) =>
    Temporal.PlainDate.from(businessDate(Temporal.Now.instant())).add({ days }).toString();
  /** OD-95: a current assignment that ended long ago, so the company is READ_ONLY. */
  async function readOnly(id: string, versionId: string) {
    const endsOn = shift(-30);
    await orm().CompanyPlanAssignment.create({
      companyId: id, sequence: 1, planVersionId: versionId, previousVersionId: null,
      startsOn: Temporal.PlainDate.from(endsOn).subtract({ days: 30 }).toString(), endsOn,
      reason: 'Fixture subscription', actorId: null,
    });
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [SettingsConfiguration, PrismaModule, AuthModule, PlatformModule, CompaniesModule, DriversModule],
    }).overrideProvider(ConfigService).useValue(configuration).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    jwt = new JwtService({ secret });
  });
  afterAll(async () => {
    if (prisma) {
      guard.assertVerified();
      for (const id of companies.splice(0)) {
        await orm().CompanyAccessEvent.where({ companyId: id }).deleteAll();
        await prisma.Worker.where({ companyId: id }).deleteAll();
        await prisma.User.where({ companyId: id }).deleteAll();
        await deleteCompanySubscriptionRows(prisma, { id });
        await prisma.Company.where({ id }).delete();
      }
      for (const id of plans.splice(0)) {
        await orm().PlatformPlanVersion.where({ planId: id }).deleteAll();
        await orm().PlatformPlan.where({ id }).delete();
      }
      await prisma.db.close();
    }
    await app?.close();
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });

  describe('OD-213 GET /company/usage', () => {
    it('returns the own company usage against the effective limits to the company administrator', async () => {
      const own = await company();
      await limitTo(own.id, { maxDrivers: 5, maxStaffUsers: 3 });
      await api().post('/drivers').set('Authorization', `Bearer ${own.token}`).set('x-fleetora-company-context', own.id)
        .send({ name: 'Fixture driver', phone: '+970591234501' }).expect(201);
      const response = await as('get', '/company/usage', own.token).expect(200);
      expect(response.headers['cache-control']).toBe('private, no-store');
      const body = data(response);
      expect(body.companyId).toBe(own.id);
      expect(body.items).toEqual([
        { key: 'drivers', limitKey: 'maxDrivers', used: 1, limit: 5, level: 'OK' },
        { key: 'staffUsers', limitKey: 'maxStaffUsers', used: 1, limit: 3, level: 'OK' },
        { key: 'merchants', limitKey: 'maxMerchants', used: 0, limit: null, level: 'UNLIMITED' },
        { key: 'parcelsThisMonth', limitKey: 'maxParcelsPerMonth', used: 0, limit: null, level: 'UNLIMITED' },
      ]);
      expect(JSON.stringify(body)).not.toMatch(/email|phone|name/i);
    });
    it('is scoped from the token: another company usage is never returned and a company id in the query is ignored', async () => {
      const first = await company(), second = await company();
      await limitTo(first.id, { maxDrivers: 1 });
      await limitTo(second.id, { maxDrivers: 9 });
      await api().post('/drivers').set('Authorization', `Bearer ${second.token}`).set('x-fleetora-company-context', second.id)
        .send({ name: 'Other driver', phone: '+970591234502' }).expect(201);
      const own = data(await as('get', `/company/usage?companyId=${second.id}`, first.token).expect(200));
      expect(own.companyId).toBe(first.id);
      expect((own.items as Body[])[0]).toMatchObject({ key: 'drivers', used: 0, limit: 1 });
    });
    it('refuses staff roles, a token claiming another company, and no token', async () => {
      const own = await company();
      for (const role of ['ACCOUNTANT', 'OPERATIONS'] as const)
        await as('get', '/company/usage', await member(own.id, role)).expect(403);
      // The company comes from the user's stored membership, so a token claiming another company never selects it.
      const other = await company();
      const forged = await jwt.signAsync({ sub: own.userId, orgId: other.id, role: 'COMPANY_ADMIN', typ: 'access' });
      const served = await api().get('/company/usage').set('Authorization', `Bearer ${forged}`).expect(200);
      expect(data(served).companyId).toBe(own.id);
      await api().get('/company/usage').expect(401);
    });
    it('is a read, so it still works when the subscription is READ_ONLY', async () => {
      const own = await company();
      await readOnly(own.id, await limitTo(own.id, { maxDrivers: 2 }));
      await as('get', '/company/usage', own.token).expect(200);
    });
  });

  describe('OD-212 profile fields', () => {
    const save = (token: string, body: Record<string, unknown>) => as('patch', '/company/profile', token).send(body);
    const events = (id: string) => orm().CompanyAccessEvent.where({ companyId: id, action: 'COMPANY_PROFILE_CHANGED' }).orderBy((e) => e.createdAt.asc()).all();

    it('stores email, website and tax number, keeps them when a save omits them and clears them with empty strings', async () => {
      const own = await company();
      const first = data(await as('get', '/company/profile', own.token).expect(200)).company as Body;
      expect(first).toMatchObject({ email: null, website: null, taxNumber: null, revision: 1 });
      const saved = data(await save(own.token, { name: 'Fixture Logistics', phone: '0591234567', address: 'Street', email: ' Info@Fixture.EXAMPLE ', website: 'https://fixture.example/about', taxNumber: 'IL 514-123/7', revision: 1 }).expect(200)).company as Body;
      expect(saved).toMatchObject({ email: 'info@fixture.example', website: 'https://fixture.example/about', taxNumber: 'IL 514-123/7', revision: 2 });
      const omitted = data(await save(own.token, { name: 'Renamed Logistics', phone: '0591234567', address: 'Street', revision: 2 }).expect(200)).company as Body;
      expect(omitted).toMatchObject({ name: 'Renamed Logistics', email: 'info@fixture.example', website: 'https://fixture.example/about', taxNumber: 'IL 514-123/7', revision: 3 });
      const cleared = data(await save(own.token, { name: 'Renamed Logistics', email: '', website: '', taxNumber: '', revision: 3 }).expect(200)).company as Body;
      expect(cleared).toMatchObject({ phone: null, address: null, email: null, website: null, taxNumber: null, revision: 4 });
      expect(await prisma.Company.where({ id: own.id }).first()).toMatchObject({ email: null, website: null, taxNumber: null });
    });

    it('audits the names of the changed fields only, never their values', async () => {
      const own = await company();
      await save(own.token, { name: 'Audit Logistics', phone: '0591234567', address: 'Street', email: 'private@fixture.example', taxNumber: 'SECRET-TAX-1', revision: 1 }).expect(200);
      await save(own.token, { name: 'Audit Logistics', phone: '0591234567', address: 'Street', website: 'https://fixture.example', revision: 2 }).expect(200);
      const [first, second] = await events(own.id);
      expect(first.details).toEqual({ revision: 2, changed: 'name,phone,address,email,taxNumber' });
      expect(second.details).toEqual({ revision: 3, changed: 'website' });
      expect(JSON.stringify([first, second])).not.toMatch(/private@fixture|SECRET-TAX|Audit Logistics|0591234567|fixture\.example/);
    });

    it.each([
      { email: 'not-an-email' }, { website: 'javascript:alert(1)' }, { website: 'ftp://fixture.example' }, { website: 'fixture.example' },
      { website: 'https://user:secret@fixture.example' }, { taxNumber: '<script>' }, { taxNumber: 'x'.repeat(41) },
    ])('refuses invalid input %j and stores nothing', async (bad) => {
      const own = await company();
      await save(own.token, { name: 'Valid name', revision: 1, ...bad }).expect(400);
      expect(await prisma.Company.where({ id: own.id }).first()).toMatchObject({ name: 'Settings fixture company', revision: 1, email: null, website: null, taxNumber: null });
      expect(await events(own.id)).toHaveLength(0);
    });

    it('refuses a stale revision and protected fields, and two saves of the same revision cannot both win', async () => {
      const own = await company();
      await save(own.token, { name: 'Stale', revision: 5 }).expect(409);
      for (const field of ['currency', 'approvalStatus', 'companyId', 'id', 'platformPlanVersionId', 'suspended'])
        await save(own.token, { name: 'Injected', revision: 1, [field]: 'x' }).expect(400);
      const results = await Promise.all([1, 2, 3].map((n) => save(own.token, { name: `Race ${n}`, revision: 1, email: `r${n}@fixture.example` })));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect((await prisma.Company.where({ id: own.id }).first())?.revision).toBe(2);
    });

    it('lets only the company administrator write, and only the own company', async () => {
      const first = await company(), second = await company();
      for (const role of ['ACCOUNTANT', 'OPERATIONS'] as const)
        await save(await member(first.id, role), { name: 'Staff attempt', revision: 1 }).expect(403);
      await save(first.token, { name: 'First renamed', revision: 1, email: 'first@fixture.example' }).expect(200);
      expect(await prisma.Company.where({ id: second.id }).first()).toMatchObject({ name: 'Settings fixture company', revision: 1, email: null });
      await api().patch('/company/profile').send({ name: 'Anonymous', revision: 1 }).expect(401);
    });

    it('OD-97: a READ_ONLY company cannot change its profile and nothing is stored or audited', async () => {
      const own = await company();
      await readOnly(own.id, await limitTo(own.id, { maxDrivers: 2 }));
      const refused = await save(own.token, { name: 'Read only attempt', revision: 1, email: 'ro@fixture.example' });
      expect(refused.status).toBe(409);
      expect(object(refused.body).code).toBe('SUBSCRIPTION_READ_ONLY');
      expect(await prisma.Company.where({ id: own.id }).first()).toMatchObject({ name: 'Settings fixture company', revision: 1, email: null });
      expect(await events(own.id)).toHaveLength(0);
    });
  });
});
