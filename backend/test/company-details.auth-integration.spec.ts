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
import { PlatformAnalyticsRepository } from '../src/modules/platform/platform-analytics.repository.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { Temporal } from 'temporal-polyfill';
import { hebronMonth } from '../src/modules/platform-plans/usage-policy.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteAllPlatformIdentityRows } from './platform-identity-cleanup.js';

const mail = {
  sendInvitationEmail: vi.fn(async (_input: { to: string; url: string }) => undefined),
  sendVerificationEmail: vi.fn(async () => undefined),
};
class SubscriptionTestMailModule {}
Global()(SubscriptionTestMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(SubscriptionTestMailModule);

const basic = { nameAr: 'الأساسية', nameEn: 'Basic', maxDrivers: 5, maxStaffUsers: 3, maxMerchants: 20, maxParcelsPerMonth: 1000 };

describe('OD-69..OD-77 platform company details, usage and list on disposable PostgreSQL', () => {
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
  let prisma: PrismaService, app: INestApplication, platform: PlatformService, owner: string;
  let analytics: PlatformAnalyticsRepository;
  const companies: string[] = [], users: string[] = [], plans: string[] = [];
  const email = () => `${randomUUID()}@example.invalid`;
  const api = () => request(app.getHttpServer());
  const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
  const call = (method: 'get' | 'post' | 'patch', path: string, token = owner) =>
    api()[method](path).auth(token, { type: 'bearer' });
  const login = async (address: string) =>
    (await api().post('/auth/signin').send({ email: address, password }).expect(200)).body.data.accessToken as string;
  const orm = () => prisma.db.orm.public;

  async function createPlan(body: Record<string, unknown> = basic) {
    const response = await call('post', '/platform/plans').send(body).expect(201);
    plans.push(response.body.data.plan.id);
    return response.body.data.plan as { id: string; versionId: string; revision: number };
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
  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies.splice(0)) {
      await prisma.Company.where({ id: companyId }).update({ primaryAdminId: null });
      await orm().CompanyAdminInvitation.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().CompanyPlanAssignment.where({ companyId }).deleteAll();
      await orm().CompanyLimitException.where({ companyId }).deleteAll();
      await orm().CompanyPayment.where({ companyId }).deleteAll();
      await prisma.Shipment.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().Worker.where({ companyId }).deleteAll();
      await orm().CompanyHeadquarters.where({ companyId }).deleteAll();
      await prisma.User.where({ companyId }).deleteAll();
      await prisma.Company.where({ id: companyId }).delete();
    }
    for (const planId of plans.splice(0)) {
      await orm().PlatformPlanEvent.where({ planId }).deleteAll();
      await orm().PlatformPlanVersion.where({ planId }).deleteAll();
      await orm().PlatformPlan.where({ id: planId }).deleteAll();
    }
    await deleteAllPlatformIdentityRows(prisma);
    for (const id of users.splice(0)) await prisma.User.where({ id }).deleteAll();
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
    analytics = module.get(PlatformAnalyticsRepository);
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
    owner = await login(address);
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('BR-049 analytics aggregates one company population across Hebron boundaries and plan versions', async () => {
    const actor = jwt.verify<TokenPayload>(owner);
    const empty = await analytics.overview(actor, Temporal.Instant.from('2000-01-01T00:00:00Z'));
    expect(empty.assignedPlans).toEqual({ status: 'ready', total: 0, groups: [] });
    expect(empty.registrations.status).toBe('ready');
    if (empty.registrations.status === 'ready') {
      expect(empty.registrations.months.map(month => month.count)).toEqual(Array(12).fill(0));
    }
    const now = Temporal.Instant.from('2026-04-01T00:00:00Z');
    const before = await analytics.overview(actor, now);
    if (before.registrations.status !== 'ready' || before.assignedPlans.status !== 'ready') throw new Error('Missing baseline analytics');
    const baselineMonths = before.registrations.months;
    const plan = await createPlan();
    const catalogue = orm().PlatformPlan;
    const versions = orm().PlatformPlanVersion;
    const latest = await versions.create({ planId: plan.id, version: 2, nameEn: 'Renamed', nameAr: 'الاسم الجديد' });
    await catalogue.where({ id: plan.id }).update({ currentVersion: 2, status: 'ARCHIVED' });
    const legacy = await catalogue.where({ systemKey: 'LEGACY' }).first();
    if (!legacy) throw new Error('Missing Legacy fixture');
    const legacyVersion = await versions.where({ planId: legacy.id, version: legacy.currentVersion }).first();
    if (!legacyVersion) throw new Error('Missing Legacy version');
    const rows = [
      ['2026-03-31T20:59:59Z', plan.versionId],
      ['2026-03-31T21:00:00Z', latest.id],
      ['2026-03-31T21:00:01Z', legacyVersion.id],
      ['2025-03-31T21:00:00Z', null],
      ['2026-04-01T00:00:01Z', null],
    ] as const;
    for (const [createdAt, platformPlanVersionId] of rows) {
      const company = await prisma.Company.create({ name: 'Analytics fixture', createdAt: Temporal.Instant.from(createdAt), platformPlanVersionId });
      companies.push(company.id);
    }
    const result = await analytics.overview(actor, now);
    expect(result).toMatchObject({ asOf: '2026-04-01T00:00:00Z', timeZone: 'Asia/Hebron' });
    if (result.registrations.status !== 'ready' || result.assignedPlans.status !== 'ready') throw new Error('Missing analytics');
    expect(result.registrations.months).toHaveLength(12);
    expect(result.registrations.months).toContainEqual({ month: '2025-05', count: 0, partial: false });
    expect(result.registrations.months.map((month, index) => month.count - baselineMonths[index].count))
      .toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
    expect(result.registrations.months.filter(month => month.partial)).toEqual([expect.objectContaining({ month: '2026-04', partial: true })]);
    expect(result.assignedPlans.total - before.assignedPlans.total).toBe(4);
    expect(result.assignedPlans.groups.reduce((total, group) => total + group.count, 0)).toBe(result.assignedPlans.total);
    expect(result.assignedPlans.groups).toContainEqual({ planId: plan.id, nameEn: 'Renamed', nameAr: 'الاسم الجديد', status: 'ARCHIVED', count: 2, legacy: false });
    for (const planId of [legacy.id, null]) {
      const beforeCount = before.assignedPlans.groups.find(group => group.planId === planId)?.count ?? 0;
      expect(result.assignedPlans.groups.find(group => group.planId === planId)).toMatchObject({ count: beforeCount + 1, legacy: planId !== null });
    }
  });

  it('OD-55 analytics rejects anonymous, company and stale platform sessions', async () => {
    const path = '/platform/analytics/overview';
    await api().get(path).expect(401);
    const company = await signup();
    await call('get', path, company.token).expect(403);
    const forged = jwt.sign({ sub: company.userId, role: 'PLATFORM_ADMIN', orgId: '', typ: 'access' });
    await call('get', path, forged).expect(403);
    await call('get', path).expect('cache-control', 'private, no-store').expect(200);
    const actor = jwt.verify<TokenPayload>(owner);
    await prisma.User.where({ id: actor.sub }).update({ authVersion: (actor.sessionVersion ?? 0) + 1 });
    await call('get', path).expect(401);
  });

  it('BR-049 an unavailable plan aggregate leaves registrations available', async () => {
    const plan = await createPlan();
    await orm().PlatformPlan.where({ id: plan.id }).update({ currentVersion: 99 });
    const company = await prisma.Company.create({ name: 'Incomplete catalogue fixture', platformPlanVersionId: plan.versionId });
    companies.push(company.id);
    const response = await call('get', '/platform/analytics/overview').expect(200);
    expect(response.body.data).toMatchObject({
      registrations: { status: 'ready', months: expect.arrayContaining([expect.objectContaining({ partial: true })]) },
      assignedPlans: { status: 'unavailable' },
    });
    expect(response.body.data.assignedPlans).not.toHaveProperty('total');
  });

  it('OD-221 the live cutoff is the database clock: a company created just before the request is counted even when the app clock lags', async () => {
    // Root cause of the old BR-049 flake: asOf came from the Node clock, createdAt from PostgreSQL's,
    // and on Windows Node's wall clock lags PostgreSQL's by about 1-5 ms. Pin the app clock an hour
    // behind to make that lag deterministic; the cutoff must not depend on it.
    const behind = Temporal.Now.instant().subtract({ hours: 1 });
    const plan = await createPlan();
    await orm().PlatformPlan.where({ id: plan.id }).update({ currentVersion: 99 });
    const company = await prisma.Company.create({ name: 'Clock skew fixture', platformPlanVersionId: plan.versionId });
    companies.push(company.id);
    const clock = vi.spyOn(Temporal.Now, 'instant').mockReturnValue(behind);
    try {
      const response = await call('get', '/platform/analytics/overview').expect(200);
      // The just-created company is visible: its incomplete plan makes the plan aggregate unavailable.
      expect(response.body.data.assignedPlans).toEqual({ status: 'unavailable' });
      expect(Temporal.Instant.compare(Temporal.Instant.from(response.body.data.asOf), behind)).toBeGreaterThan(0);
    } finally {
      clock.mockRestore();
    }
  });

  // Fixture rows outside the company's own records, created directly (no product API exists for them here).
  async function seed(companyId: string, requestedBy: string) {
    const merchant = (name: string, active: boolean) => orm().Merchant.create({
      companyId, name, contactName: 'Owner', phone: '0591234567', pickupAddress: 'Pickup address', city: 'Nablus',
      currency: 'JOD', deliveryFeeMinor: 200n, returnFeeMinor: 100n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true, active,
    });
    const active = await merchant('Customer-facing merchant name', true);
    await merchant('Paused merchant', false);
    await orm().Worker.create({ companyId, fullName: 'Driver one', phone: '0591111111', status: 'OFFLINE' });
    await orm().Worker.create({ companyId, fullName: 'Driver suspended', phone: '0591111112', status: 'OFFLINE' });
    await orm().Worker.create({ companyId, fullName: 'Driver offboarded', phone: '0591111113', status: 'OFFLINE', offboardedAt: Temporal.Now.instant() });
    const month = hebronMonth();
    const parcel = (createdAt: Temporal.Instant, status: 'CREATED' | 'CANCELLED' = 'CREATED') => prisma.Shipment.create({
      companyId, requestedBy, merchantId: active.id, destination: 'Secret customer street', status, custody: 'MERCHANT', codMinor: 7777n, currency: 'JOD', createdAt,
    });
    const from = Temporal.Instant.from(month.from);
    await parcel(from.subtract({ minutes: 1 })); // last minute of the previous Hebron month
    await parcel(from); // first instant of this Hebron month
    await parcel(from.add({ hours: 5 }), 'CANCELLED'); // cancelled still counts (OD-72)
    await parcel(Temporal.Now.instant()); // now, inside this Hebron month
    return { merchant: active };
  }
  async function cleanupRecords(companyId: string) {
    await prisma.Shipment.where({ companyId }).deleteAll();
    await orm().Merchant.where({ companyId }).deleteAll();
    await orm().Worker.where({ companyId }).deleteAll();
  }
  const usage = async (id: string, token = owner) =>
    (await call('get', `/platform/companies/${id}/usage`, token).expect(200)).body.data as {
      month: { month: string; from: string; to: string };
      items: { key: string; used: number; limit: number | null; level: string }[];
    };

  it('OD-55 allows only an active SUPER_ADMIN on usage, list and details', async () => {
    const company = await approved();
    const forged = jwt.sign({ sub: company.userId, role: 'PLATFORM_ADMIN', orgId: '', typ: 'access' });
    for (const path of [`/platform/companies/${company.id}/usage`, `/platform/companies/${company.id}`, '/platform/companies']) {
      await api().get(path).expect(401);
      await call('get', path, company.token).expect(403);
      await call('get', path, forged).expect(403);
    }
    await call('get', `/platform/companies/${randomUUID()}/usage`).expect(404);
  });

  it('OD-69..OD-73 counts only this company: non-offboarded drivers, active staff, all merchants, parcels this Hebron month', async () => {
    const company = await approved();
    const other = await approved();
    await seed(company.id, company.userId);
    await seed(other.id, other.userId); // must never be counted for the first company
    // An inactive staff user (e.g. an unaccepted invitation) is not counted (OD-70).
    await prisma.User.create({ fullName: 'Pending accountant', email: email(), password: 'x', role: 'ACCOUNTANT', companyId: company.id, isActive: false, isEmailVerified: false });
    const plan = await createPlan({ ...basic, maxDrivers: 2, maxStaffUsers: 1, maxMerchants: 10, maxParcelsPerMonth: 3 });
    await call('post', `/platform/companies/${company.id}/subscription/assignments`).send({ planId: plan.id, reason: 'Basic', expectedSequence: 1 }).expect(201);
    try {
      const result = await usage(company.id);
      expect(result.month.month).toBe(hebronMonth().month);
      expect(Object.fromEntries(result.items.map((item) => [item.key, [item.used, item.limit, item.level]]))).toEqual({
        drivers: [2, 2, 'AT_LIMIT'],
        staffUsers: [1, 1, 'AT_LIMIT'],
        merchants: [2, 10, 'OK'],
        parcelsThisMonth: [3, 3, 'AT_LIMIT'],
      });
      // OD-66: an active exception raises the effective limit used for the level.
      await call('post', `/platform/companies/${company.id}/subscription/exceptions`).send({ limitKey: 'maxMerchants', value: null, reason: 'Pilot' }).expect(201);
      expect((await usage(company.id)).items.find((item) => item.key === 'merchants')).toMatchObject({ used: 2, limit: null, level: 'UNLIMITED' });
      // BR-049: counts only, never customer, parcel or money data.
      const serialized = JSON.stringify(await usage(company.id));
      for (const forbidden of ['Customer-facing merchant name', '0591234567', 'Secret customer street', '7777', 'Driver one', 'codMinor'])
        expect(serialized).not.toContain(forbidden);
    } finally {
      await cleanupRecords(company.id);
      await cleanupRecords(other.id);
    }
  });

  it('OD-76 returns the status history newest first with from → to, actor and reason', async () => {
    const company = await approved();
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'suspend', reason: 'Security review', revision: 2 }).expect(201);
    await call('post', `/platform/companies/${company.id}/transitions`).send({ action: 'reactivate', revision: 3 }).expect(201);
    // Back-to-back requests can land in the same millisecond, and the history
    // has no tie-breaker within one (OD-152). Pin each status event to an
    // explicit instant so "newest first" is decided by createdAt alone.
    const order = ['COMPANY_REGISTRATION_REQUESTED', 'COMPANY_APPROVED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED'];
    const base = Temporal.Instant.from('2026-12-01T10:00:00Z');
    const pin = async (stepMs: number) => {
      for (const [index, action] of order.entries()) {
        await orm().CompanyAccessEvent.where({ companyId: company.id, action }).update({ createdAt: base.add({ milliseconds: index * stepMs }) });
      }
    };
    const history = async () => (await call('get', `/platform/companies/${company.id}`).expect(200)).body.data;
    const expected = [
      ['COMPANY_REACTIVATED', 'SUSPENDED', 'ACTIVE', null],
      ['COMPANY_SUSPENDED', 'ACTIVE', 'SUSPENDED', 'Security review'],
      ['COMPANY_APPROVED', 'PENDING', 'ACTIVE', null],
      ['COMPANY_REGISTRATION_REQUESTED', null, 'PENDING', null],
    ];
    const shape = (data: { statusHistory: { action: string; from: string | null; to: string; reason: string | null }[] }) =>
      data.statusHistory.map((entry) => [entry.action, entry.from, entry.to, entry.reason]);
    // One millisecond apart: the smallest gap the ordering must still respect.
    await pin(1);
    const details = await history();
    expect(shape(details)).toEqual(expected);
    expect(details.statusHistory.map((entry: { at: string }) => entry.at)).toEqual([3, 2, 1, 0].map((ms) => base.add({ milliseconds: ms }).toString()));
    // Whole seconds apart.
    await pin(1000);
    const seconds = await history();
    expect(shape(seconds)).toEqual(expected);
    expect(seconds.statusHistory.map((entry: { at: string }) => entry.at)).toEqual([3, 2, 1, 0].map((s) => base.add({ seconds: s }).toString()));
    expect(details.statusHistory[0].actorName).toBe('Owner');
    // A grandfathered company without status events shows one "since registration" entry.
    await orm().CompanyAccessEvent.where({ companyId: company.id }).deleteAll();
    const bare = (await call('get', `/platform/companies/${company.id}`).expect(200)).body.data;
    expect(bare.statusHistory).toEqual([expect.objectContaining({ action: 'SINCE_REGISTRATION', to: 'ACTIVE', actorName: null })]);
    expect(JSON.stringify(bare.headquarters ?? {})).not.toMatch(/latitude|longitude/);
  });

  it('OD-76 keeps the written order of status events that share one timestamp', async () => {
    const company = await approved();
    await orm().CompanyAccessEvent.where({ companyId: company.id }).deleteAll();
    const actorId = jwt.verify<TokenPayload>(owner).sub;
    const sameInstant = Temporal.Instant.from('2026-12-01T10:00:00.123456Z');
    const written = [
      'COMPANY_REGISTRATION_REQUESTED', 'COMPANY_APPROVED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED',
      'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED',
    ];
    for (const action of written)
      await orm().CompanyAccessEvent.create({ companyId: company.id, actorId, action, details: {}, createdAt: sameInstant });
    const details = (await call('get', `/platform/companies/${company.id}`).expect(200)).body.data;
    // Newest written first, in every run: a shared timestamp must never leave the order to chance.
    expect(details.statusHistory.map((entry: { action: string }) => entry.action)).toEqual([...written].reverse());
  });

  it('OD-75 lists companies with a server total, per-status tab counts, a plan filter and the HQ city', async () => {
    const pending = await signup('Directory pending');
    const active = await approved();
    const suspended = await approved();
    await call('post', `/platform/companies/${suspended.id}/transitions`).send({ action: 'suspend', reason: 'Security', revision: 2 }).expect(201);
    await orm().CompanyHeadquarters.create({ companyId: active.id, latitude: 31.9, longitude: 35.2, locality: 'Ramallah' });
    const plan = await createPlan();
    await call('post', `/platform/companies/${active.id}/subscription/assignments`).send({ planId: plan.id, reason: 'Basic', expectedSequence: 1 }).expect(201);
    try {
      const all = (await call('get', '/platform/companies?pageSize=100').expect(200)).body.data;
      const ours = [pending.id, active.id, suspended.id];
      expect(all.items.filter((item: { id: string }) => ours.includes(item.id))).toHaveLength(3);
      expect(all.total).toBe(all.counts.ALL);
      expect(all.counts.ALL).toBe(all.counts.PENDING + all.counts.ACTIVE + all.counts.SUSPENDED + all.counts.REJECTED);
      const suspendedOnly = (await call('get', '/platform/companies?status=SUSPENDED&pageSize=100').expect(200)).body.data;
      expect(suspendedOnly.total).toBe(all.counts.SUSPENDED);
      expect(suspendedOnly.counts).toEqual(all.counts); // tab counts ignore the selected tab
      const byPlan = (await call('get', `/platform/companies?planId=${plan.id}`).expect(200)).body.data;
      expect(byPlan.items.map((item: { id: string }) => item.id)).toEqual([active.id]);
      expect(byPlan.total).toBe(1);
      expect(byPlan.items[0]).toMatchObject({ city: 'Ramallah', platformPlan: { nameEn: 'Basic' } });
      await call('get', '/platform/companies?planId=basic').expect(400);
    } finally {
      await orm().CompanyHeadquarters.where({ companyId: active.id }).deleteAll();
    }
  });
});
