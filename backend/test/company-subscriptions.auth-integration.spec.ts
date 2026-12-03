import 'temporal-polyfill/full/global';
import {
  Global,
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { PlatformModule } from '../src/modules/platform/platform.module.js';
import { PlatformPlansModule } from '../src/modules/platform-plans/platform-plans.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { PlatformService } from '../src/modules/platform/platform.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { subscriptionToday } from '../src/modules/platform-plans/subscription-policy.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';

const mail = {
  sendInvitationEmail: vi.fn(async (_input: { to: string; url: string }) => undefined),
  sendVerificationEmail: vi.fn(async () => undefined),
};
class SubscriptionTestMailModule {}
Global()(SubscriptionTestMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(SubscriptionTestMailModule);

const basic = { nameAr: 'الأساسية', nameEn: 'Basic', maxDrivers: 5, maxStaffUsers: 3, maxMerchants: 20, maxParcelsPerMonth: 1000 };
const pro = { nameAr: 'الاحترافية', nameEn: 'Pro', maxDrivers: 20, maxStaffUsers: 10, maxMerchants: null, maxParcelsPerMonth: 5000 };

describe('OD-62..OD-68 company plan assignment, exceptions and payments on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const config = new ConfigService({
    FRONTEND_URL: 'https://example.invalid',
    NODE_ENV: 'test',
    SALT_ROUNDS: 4,
    ACCESS_TOKEN_SECRET: 'subscriptions-access-test-secret-only',
    REFRESH_TOKEN_SECRET: 'subscriptions-refresh-test-secret-only',
  });
  const jwt = new JwtService({ secret: 'subscriptions-access-test-secret-only' });
  const password = 'SubsPass1';
  let prisma: PrismaService, app: INestApplication, platform: PlatformService, owner: string, ownerId: string;
  const companies: string[] = [], users: string[] = [], plans: string[] = [];
  const email = () => `${randomUUID()}@example.invalid`;
  const api = () => request(app.getHttpServer());
  const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
  const call = (method: 'get' | 'post' | 'patch', path: string, token = owner) =>
    api()[method](path).auth(token, { type: 'bearer' });
  const login = async (address: string) =>
    (await api().post('/auth/signin').send({ email: address, password }).expect(200)).body.data.accessToken as string;
  const orm = () => prisma.db.orm.public;
  const base = (id: string) => `/platform/companies/${id}/subscription`;
  const read = async (id: string) => (await call('get', base(id)).expect(200)).body.data;

  async function createPlan(body: Record<string, unknown> = basic) {
    const response = await call('post', '/platform/plans').send(body).expect(201);
    plans.push(response.body.data.plan.id);
    return response.body.data.plan as { id: string; versionId: string; revision: number };
  }
  async function legacy() {
    const plan = await orm().PlatformPlan.where({ systemKey: 'LEGACY' }).first();
    const version = plan ? await orm().PlatformPlanVersion.where({ planId: plan.id, version: 1 }).first() : null;
    if (!plan || !version) throw new Error('Legacy v1 missing; run the catalogue migration');
    return { plan, version };
  }
  async function signup(name = 'Subscription company') {
    const address = email();
    const response = await api().post('/auth/signup').send({ name, email: address, password, currency: 'JOD' }).expect(201);
    const user = await prisma.User.where({ id: response.body.data.userId }).first();
    if (!user?.companyId) throw new Error('Missing signup fixture');
    companies.push(user.companyId);
    users.push(user.id);
    await prisma.User.where({ id: user.id }).update({ isEmailVerified: true });
    return { id: user.companyId, userId: user.id, token: await login(address) };
  }
  async function approved() {
    const company = await signup();
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'approve', revision: 1 }).expect(201);
    return company;
  }
  const assign = (id: string, body: Record<string, unknown>) => call('post', `${base(id)}/assignments`).send(body);
  async function latestMatchesLink(companyId: string) {
    const rows = await orm().CompanyPlanAssignment.where({ companyId }).all();
    const latest = rows.sort((a, b) => b.sequence - a.sequence)[0];
    const company = await prisma.Company.where({ id: companyId }).first();
    expect(company?.platformPlanVersionId).toBe(latest?.planVersionId);
    return rows;
  }
  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies.splice(0)) {
      await prisma.Company.where({ id: companyId }).update({ primaryAdminId: null });
      await orm().CompanyAdminInvitation.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().CompanyPlanAssignment.where({ companyId }).deleteAll();
      await orm().CompanyLimitException.where({ companyId }).deleteAll();
      await orm().CompanyPayment.where({ companyId }).deleteAll();
      await prisma.User.where({ companyId }).deleteAll();
      await prisma.Company.where({ id: companyId }).delete();
    }
    for (const planId of plans.splice(0)) {
      await orm().PlatformPlanEvent.where({ planId }).deleteAll();
      await orm().PlatformPlanVersion.where({ planId }).deleteAll();
      await orm().PlatformPlan.where({ id: planId }).deleteAll();
    }
    await orm().PlatformAccessEvent.deleteAll();
    await orm().PlatformInvitation.deleteAll();
    await orm().PlatformStaff.deleteAll();
    await orm().PlatformAdminGrant.deleteAll();
    for (const id of users.splice(0)) await prisma.User.where({ id }).deleteAll();
  }
  async function superAdmin() {
    const address = email();
    const issued = await call('post', '/platform/invitations').send({ email: address }).expect(201);
    await api().post('/platform/invitations/accept')
      .send({ token: tokenOf(issued.body.data.activationUrl), name: 'Second Super Admin', password }).expect(201);
    const user = await prisma.User.where({ email: address }).first();
    if (!user) throw new Error('Missing invited Super Admin');
    users.push(user.id);
    return { id: user.id, token: await login(address) };
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule, SubscriptionTestMailModule, AuthModule, PlatformModule, PlatformPlansModule, CompaniesModule,
      ],
    }).overrideProvider(ConfigService).useValue(config).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0, '127.0.0.1');
    platform = module.get(PlatformService);
  }, 30000);
  beforeEach(async () => {
    await cleanup();
    mail.sendInvitationEmail.mockClear();
    const address = email();
    await platform.bootstrap(address);
    await api().post('/platform/invitations/accept')
      .send({ token: tokenOf(mail.sendInvitationEmail.mock.calls.at(-1)![0].url), name: 'Owner', password }).expect(201);
    const user = await prisma.User.where({ email: address }).first();
    if (!user) throw new Error('Missing owner');
    users.push(user.id);
    ownerId = user.id;
    owner = await login(address);
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('OD-55 allows only an active SUPER_ADMIN on every subscription endpoint and writes nothing otherwise', async () => {
    const plan = await createPlan();
    const company = await approved();
    const exception = (await call('post', `${base(company.id)}/exceptions`)
      .send({ limitKey: 'maxDrivers', value: null, reason: 'Pilot' }).expect(400));
    expect(exception.body.message).toBe('This limit is already unlimited');
    const second = await superAdmin();
    await call('patch', `/platform/staff/${second.id}`).send({ active: false }).expect(200);
    const forged = jwt.sign({ sub: company.userId, role: 'PLATFORM_ADMIN', orgId: '', typ: 'access' });
    const id = randomUUID();
    const endpoints: ['get' | 'post', string, Record<string, unknown> | undefined][] = [
      ['get', base(company.id), undefined],
      ['post', `${base(company.id)}/assignments`, { planId: plan.id, reason: 'r', expectedSequence: 1 }],
      ['post', `${base(company.id)}/exceptions`, { limitKey: 'maxDrivers', value: 9, reason: 'r' }],
      ['post', `${base(company.id)}/exceptions/${id}/remove`, { revision: 1 }],
      ['post', `${base(company.id)}/payments`, { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '10.000', currency: 'JOD' }],
      ['post', `${base(company.id)}/payments/${id}/void`, { revision: 1, reason: 'r' }],
    ];
    for (const [method, path, body] of endpoints) {
      await api()[method](path).send(body).expect(401);
      await call(method, path, company.token).send(body).expect(403);
      await call(method, path, forged).send(body).expect(403);
      await call(method, path, second.token).send(body).expect(401);
    }
    expect(await orm().CompanyPlanAssignment.where({ companyId: company.id }).all()).toHaveLength(1);
    expect(await orm().CompanyLimitException.where({ companyId: company.id }).all()).toHaveLength(0);
    expect(await orm().CompanyPayment.where({ companyId: company.id }).all()).toHaveLength(0);
  });

  it('OD-57/OD-62 every company starts with a baseline assignment equal to its Legacy link', async () => {
    const { version } = await legacy();
    const signed = await signup();
    const created = (await call('post', '/platform/companies')
      .send({ name: 'Platform created', currency: 'ILS', adminName: 'Admin', adminEmail: email() }).expect(201)).body.data.company;
    companies.push(created.id);
    for (const id of [signed.id, created.id]) {
      const rows = await latestMatchesLink(id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ sequence: 1, planVersionId: version.id, previousVersionId: null, startsOn: subscriptionToday(), endsOn: null });
    }
  });

  it('OD-62 assigns the current version from today, keeps the full history and moves the link in the same transaction', async () => {
    const { version: legacyV1 } = await legacy();
    const company = await approved();
    const plan = await createPlan();
    const first = await assign(company.id, { planId: plan.id, endsOn: '2099-12-31', reason: 'Upgrade to Basic', expectedSequence: 1 }).expect(201);
    expect(first.body.data.current).toMatchObject({ planId: plan.id, versionId: plan.versionId, startsOn: subscriptionToday(), endsOn: '2099-12-31', sequence: 2 });
    // OD-60: an edit creates version 2; a later assignment takes the plan's current version.
    const edited = (await call('post', `/platform/plans/${plan.id}/versions`).send({ ...basic, maxDrivers: 8, revision: plan.revision }).expect(201)).body.data.plan;
    await assign(company.id, { planId: plan.id, reason: 'Renewal on v2', expectedSequence: 2 }).expect(201);
    const { plan: legacyPlan } = await legacy();
    await assign(company.id, { planId: legacyPlan.id, reason: 'Back to Legacy', expectedSequence: 3 }).expect(201);
    const rows = await latestMatchesLink(company.id);
    expect(rows.sort((a, b) => a.sequence - b.sequence).map((r) => [r.sequence, r.previousVersionId, r.planVersionId, r.actorId])).toEqual([
      [1, null, legacyV1.id, null],
      [2, legacyV1.id, plan.versionId, ownerId],
      [3, plan.versionId, edited.versionId, ownerId],
      [4, edited.versionId, legacyV1.id, ownerId],
    ]);
    const view = await read(company.id);
    expect(view.assignments.map((a: { sequence: number; reason: string }) => [a.sequence, a.reason])).toEqual([
      [4, 'Back to Legacy'], [3, 'Renewal on v2'], [2, 'Upgrade to Basic'], [1, 'Initial plan link (OD-57)'],
    ]);
    expect(view.assignments[0]).toMatchObject({ actorName: 'Owner', from: { nameEn: 'Basic', version: 2 }, to: { nameEn: 'Legacy', version: 1 } });
    // A system entry is derived from the missing actor (the OD-57 baseline), never stored.
    expect(view.assignments.map((x: { system: boolean }) => x.system)).toEqual([false, false, false, true]);
    const events = await orm().CompanyAccessEvent.where({ companyId: company.id, action: 'PLAN_ASSIGNED' }).all();
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.actorId === ownerId)).toBe(true);
  });

  it('OD-60/OD-64/OD-65 rejects archived plans, Legacy end dates, past end dates and start dates without writing', async () => {
    const company = await approved();
    const plan = await createPlan();
    await call('post', `/platform/plans/${plan.id}/archive`).send({ revision: plan.revision }).expect(201);
    const archived = await assign(company.id, { planId: plan.id, reason: 'r', expectedSequence: 1 }).expect(409);
    expect(archived.body.message).toBe('Archived plans cannot be assigned');
    const { plan: legacyPlan } = await legacy();
    expect((await assign(company.id, { planId: legacyPlan.id, endsOn: '2099-01-01', reason: 'r', expectedSequence: 1 }).expect(400)).body.message)
      .toBe('Legacy has no end date');
    const active = await createPlan(pro);
    expect((await assign(company.id, { planId: active.id, endsOn: '2000-01-01', reason: 'r', expectedSequence: 1 }).expect(400)).body.message)
      .toBe('End date must be today or later');
    await assign(company.id, { planId: active.id, startsOn: '2099-01-01', reason: 'r', expectedSequence: 1 }).expect(400);
    await assign(company.id, { planId: randomUUID(), reason: 'r', expectedSequence: 1 }).expect(404);
    expect(await latestMatchesLink(company.id)).toHaveLength(1);
  });

  it('OD-62 stale and concurrent assignments: the editor that saw an older assignment gets 409', async () => {
    const company = await approved();
    const plan = await createPlan();
    const results = await Promise.all([
      assign(company.id, { planId: plan.id, reason: 'first', expectedSequence: 1 }),
      assign(company.id, { planId: plan.id, reason: 'second', expectedSequence: 1 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await assign(company.id, { planId: plan.id, reason: 'stale', expectedSequence: 1 }).expect(409)).body.message)
      .toBe('Subscription changed; reload and try again');
    expect(await latestMatchesLink(company.id)).toHaveLength(2);
  });

  it('OD-68 assigns a plan in any company state (pending, suspended)', async () => {
    const plan = await createPlan();
    const pending = await signup();
    await assign(pending.id, { planId: plan.id, reason: 'Pending company', expectedSequence: 1 }).expect(201);
    const suspended = await approved();
    await call('post', `/platform/companies/${suspended.id}/transitions`).send({ action: 'suspend', reason: 'Security', revision: 2 }).expect(201);
    await assign(suspended.id, { planId: plan.id, reason: 'Suspended company', expectedSequence: 1 }).expect(201);
    await latestMatchesLink(pending.id);
    await latestMatchesLink(suspended.id);
  });

  it('BR-050/OD-66 exceptions only raise limits; effective limits take the higher value; removal keeps the row', async () => {
    const company = await approved();
    const plan = await createPlan();
    await assign(company.id, { planId: plan.id, reason: 'Basic', expectedSequence: 1 }).expect(201);
    expect((await call('post', `${base(company.id)}/exceptions`).send({ limitKey: 'maxDrivers', value: 5, reason: 'Same' }).expect(400)).body.message)
      .toBe('An exception can only raise a limit');
    const added = (await call('post', `${base(company.id)}/exceptions`).send({ limitKey: 'maxDrivers', value: 12, reason: 'Pilot', endsOn: '2099-01-01' }).expect(201)).body.data;
    await call('post', `${base(company.id)}/exceptions`).send({ limitKey: 'maxParcelsPerMonth', value: null, reason: 'Unlimited parcels' }).expect(201);
    await call('post', `${base(company.id)}/exceptions`).send({ limitKey: 'maxDrivers', value: 30, reason: 'Again' }).expect(409);
    let view = await read(company.id);
    expect(view.limits.plan).toEqual({ maxDrivers: 5, maxStaffUsers: 3, maxMerchants: 20, maxParcelsPerMonth: 1000 });
    expect(view.limits.effective).toEqual({ maxDrivers: 12, maxStaffUsers: 3, maxMerchants: 20, maxParcelsPerMonth: null });
    // A later upgrade is never reduced by the old exception (OD-66).
    const upgrade = await createPlan(pro);
    await assign(company.id, { planId: upgrade.id, reason: 'Pro', expectedSequence: 2 }).expect(201);
    view = await read(company.id);
    expect(view.limits.effective).toMatchObject({ maxDrivers: 20, maxMerchants: null, maxParcelsPerMonth: null });
    const exception = view.exceptions.find((e: { limitKey: string }) => e.limitKey === 'maxDrivers');
    expect(exception).toMatchObject({ id: added.exception.id, state: 'ACTIVE', createdByName: 'Owner', revision: 1 });
    await call('post', `${base(company.id)}/exceptions/${exception.id}/remove`).send({ revision: 2 }).expect(409);
    await call('post', `${base(company.id)}/exceptions/${exception.id}/remove`).send({ revision: 1 }).expect(201);
    await call('post', `${base(company.id)}/exceptions/${exception.id}/remove`).send({ revision: 2 }).expect(409);
    const stored = await orm().CompanyLimitException.where({ id: exception.id }).first();
    expect(stored).toMatchObject({ removedById: ownerId, revision: 2 });
    expect((await read(company.id)).exceptions.find((e: { id: string }) => e.id === exception.id)).toMatchObject({ state: 'REMOVED', removedByName: 'Owner' });
    const actions = (await orm().CompanyAccessEvent.where({ companyId: company.id }).all()).map((e) => e.action);
    expect(actions.filter((a) => a === 'LIMIT_EXCEPTION_ADDED')).toHaveLength(2);
    expect(actions.filter((a) => a === 'LIMIT_EXCEPTION_REMOVED')).toHaveLength(1);
  });

  it('OD-18/OD-63/OD-67 records payments in minor units, defaults nothing silently, and voids without deleting', async () => {
    const company = await approved();
    const recorded = (await call('post', `${base(company.id)}/payments`)
      .send({ periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '150.250', currency: 'JOD', note: 'Bank transfer' }).expect(201)).body.data.payment;
    await call('post', `${base(company.id)}/payments`).send({ periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '20.50', currency: 'USD' }).expect(201);
    expect((await orm().CompanyPayment.where({ id: recorded.id }).first())?.amountMinor).toBe(150250n);
    for (const body of [
      { periodFrom: '2026-12-31', periodTo: '2026-12-01', amount: '1', currency: 'ILS' },
      { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '0', currency: 'ILS' },
      { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '1.234', currency: 'ILS' },
      { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '1', currency: 'GBP' },
    ]) await call('post', `${base(company.id)}/payments`).send(body).expect(400);
    await call('post', `${base(company.id)}/payments/${recorded.id}/void`).send({ revision: 2, reason: 'Duplicate' }).expect(409);
    await call('post', `${base(company.id)}/payments/${recorded.id}/void`).send({ revision: 1, reason: 'Duplicate' }).expect(201);
    await call('post', `${base(company.id)}/payments/${recorded.id}/void`).send({ revision: 2, reason: 'Again' }).expect(409);
    const view = await read(company.id);
    expect(view.currency).toBe('JOD');
    expect(view.payments).toHaveLength(2);
    expect(view.payments.find((p: { id: string }) => p.id === recorded.id)).toMatchObject({
      amount: '150.250', currency: 'JOD', note: 'Bank transfer', recordedByName: 'Owner', voidReason: 'Duplicate', voidedByName: 'Owner',
    });
    const actions = (await orm().CompanyAccessEvent.where({ companyId: company.id }).all()).map((e) => e.action);
    expect(actions.filter((a) => a === 'PAYMENT_RECORDED')).toHaveLength(2);
    expect(actions.filter((a) => a === 'PAYMENT_VOIDED')).toHaveLength(1);
  });

  it('keeps subscriptions isolated per company and out of the company app', async () => {
    const a = await approved(), b = await approved();
    const plan = await createPlan();
    await assign(a.id, { planId: plan.id, reason: 'A only', expectedSequence: 1 }).expect(201);
    const paid = (await call('post', `${base(a.id)}/payments`).send({ periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '5.000', currency: 'JOD' }).expect(201)).body.data.payment;
    const added = (await call('post', `${base(a.id)}/exceptions`).send({ limitKey: 'maxDrivers', value: 9, reason: 'A' }).expect(201)).body.data.exception;
    // Another company's record id under this company's path is not found.
    await call('post', `${base(b.id)}/payments/${paid.id}/void`).send({ revision: 1, reason: 'x' }).expect(404);
    await call('post', `${base(b.id)}/exceptions/${added.id}/remove`).send({ revision: 1 }).expect(404);
    const other = await read(b.id);
    expect(other.assignments).toHaveLength(1);
    expect(other.exceptions).toEqual([]);
    expect(other.payments).toEqual([]);
    await call('get', base(randomUUID())).expect(404);
    const profile = (await call('get', '/company/profile', a.token).expect(200)).body.data;
    expect(JSON.stringify(profile)).not.toMatch(/payment|exception|assignment/i);
  });

  it('OD-62/OD-67 RESTRICT: a company with plan history or payments cannot be deleted, and nothing is lost', async () => {
    const company = await approved();
    await call('post', `${base(company.id)}/payments`).send({ periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '1.000', currency: 'JOD' }).expect(201);
    await prisma.Company.where({ id: company.id }).update({ primaryAdminId: null });
    await orm().CompanyAdminInvitation.where({ companyId: company.id }).deleteAll();
    await orm().CompanyAccessEvent.where({ companyId: company.id }).deleteAll();
    await prisma.User.where({ companyId: company.id }).deleteAll();
    await expect(prisma.Company.where({ id: company.id }).delete()).rejects.toMatchObject({
      kind: 'sql_query',
      sqlState: '23001', // RESTRICT
      constraint: expect.stringMatching(/^company_(plan_assignments|payments)_companyId_fkey$/),
    });
    expect(await orm().CompanyPlanAssignment.where({ companyId: company.id }).all()).toHaveLength(1);
    expect(await orm().CompanyPayment.where({ companyId: company.id }).all()).toHaveLength(1);
  });

  it('UX-01 searches active plans on the server by either name with Arabic folding', async () => {
    const plan = await createPlan({ ...basic, nameAr: 'الباقة الأساسيّة', nameEn: 'Basic Plus' });
    await createPlan(pro);
    const search = async (query: string) =>
      (await call('get', `/platform/plans?${new URLSearchParams({ status: 'ACTIVE', search: query })}`).expect(200)).body.data.items
        .map((item: { id: string }) => item.id);
    expect(await search('اساسيه')).toEqual([plan.id]);
    expect(await search('plus')).toEqual([plan.id]);
    await call('get', `/platform/plans?search=${'x'.repeat(101)}`).expect(400);
  });
});
