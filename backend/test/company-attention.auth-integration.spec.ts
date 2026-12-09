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
import { Temporal } from 'temporal-polyfill';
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
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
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

describe('platform needs-attention inbox and company-list subscription filters on disposable PostgreSQL', () => {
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

  /** Directly place the current assignment's end date (the API only allows future dates). */
  async function endOn(companyId: string, endsOn: string | null) {
    const current = await orm().CompanyPlanAssignment.where({ companyId }).orderBy((a) => a.sequence.desc()).first();
    if (!current) throw new Error('Missing assignment');
    await orm().CompanyPlanAssignment.where({ id: current.id }).update({ startsOn: '2000-01-01', endsOn });
  }
  const day = (offset: number) => Temporal.Now.zonedDateTimeISO('Asia/Hebron').toPlainDate().add({ days: offset }).toString();
  async function named(label: string, endsOn: string | null) {
    const company = await approved();
    await orm().Company.where({ id: company.id }).update({ name: label });
    await endOn(company.id, endsOn);
    return company.id;
  }
  const list = async (query: string) =>
    (await call('get', `/platform/companies?pageSize=100&${query}`).expect(200)).body.data as {
      items: { id: string; name: string; subscriptionPhase: string }[]; total: number;
    };

  it('401 without a session, 403 for a company admin, and the attention endpoint is read-only', async () => {
    await api().get('/platform/attention').expect(401);
    const company = await approved();
    await call('get', '/platform/attention', company.token).expect(403);
    await call('post', '/platform/attention').expect(404);
    await call('get', '/platform/attention').expect(200);
  });

  it('lists pending, grace, read-only, expiring and near-limit companies, and skips healthy, suspended and rejected ones', async () => {
    const grace = await named('Attn grace', day(-3));
    const readOnly = await named('Attn readonly', day(-30));
    const soon = await named('Attn soon', day(5));
    const healthy = await named('Attn healthy', day(120));
    const suspended = await named('Attn suspended', day(-30));
    await call('post', `/platform/companies/${suspended}/transitions`).send({ action: 'suspend', reason: 'test', revision: 2 }).expect(201);
    const pending = await signup('Attn pending');
    const tight = await createPlan({ ...basic, nameEn: 'Tight', maxStaffUsers: 1 });
    const nearId = await named('Attn near', null);
    await call('post', `/platform/companies/${nearId}/subscription/assignments`).send({ planId: tight.id, reason: 'Tight', expectedSequence: 1 }).expect(201);

    const body = (await call('get', '/platform/attention').expect(200)).body.data as {
      items: { companyId: string; reasons: string[]; nearLimit: string[] }[]; counts: Record<string, number>;
    };
    const reasons = (id: string) => body.items.find((item) => item.companyId === id)?.reasons;
    expect(reasons(grace)).toEqual(['GRACE']);
    expect(reasons(readOnly)).toEqual(['READ_ONLY']);
    expect(reasons(soon)).toEqual(['EXPIRING_SOON']);
    expect(reasons(pending.id)).toEqual(['PENDING_APPROVAL']);
    expect(reasons(nearId)).toEqual(['NEAR_LIMIT']);
    expect(body.items.find((item) => item.companyId === nearId)?.nearLimit).toEqual(['staffUsers']);
    for (const id of [healthy, suspended]) expect(reasons(id)).toBeUndefined();
    expect(body.counts.READ_ONLY).toBeGreaterThanOrEqual(1);
    // Aggregate facts only: no money, parcels, merchants or contact data in a row.
    expect(Object.keys(body.items[0]!).sort()).toEqual(['companyId', 'endsOn', 'name', 'nearLimit', 'reasons', 'status']);
  });

  it('OD-95: a phase filter and the phase shown in each row never disagree, and every company is in exactly one phase', async () => {
    const ids = {
      none: await named('Phase none', null),
      today: await named('Phase today', day(0)),
      grace: await named('Phase grace', day(-7)),
      readOnly: await named('Phase readonly', day(-8)),
      future: await named('Phase future', day(40)),
    };
    const fixtures = new Set(Object.values(ids));
    const seen = new Map<string, string>();
    for (const phase of ['ACTIVE', 'GRACE', 'READ_ONLY']) {
      const page = await list(`phase=${phase}&search=Phase`);
      for (const item of page.items) {
        expect(item.subscriptionPhase, `${item.name} listed under ${phase}`).toBe(phase);
        if (fixtures.has(item.id)) {
          expect(seen.has(item.id)).toBe(false);
          seen.set(item.id, phase);
        }
      }
    }
    expect([...seen.keys()].sort()).toEqual([...fixtures].sort());
    expect(seen.get(ids.none)).toBe('ACTIVE');
    expect(seen.get(ids.today)).toBe('ACTIVE');
    expect(seen.get(ids.grace)).toBe('GRACE');
    expect(seen.get(ids.readOnly)).toBe('READ_ONLY');
    const all = await list('search=Phase');
    for (const item of all.items) expect(item.subscriptionPhase).toBe(seen.get(item.id));
  });

  it('filters by expiry window, near-limit and combines them with search, and reports the filtered total', async () => {
    const in5 = await named('Window five', day(5));
    const in20 = await named('Window twenty', day(20));
    const in50 = await named('Window fifty', day(50));
    const ids = (page: { items: { id: string }[] }) => page.items.map((item) => item.id);
    const seven = await list('expiresWithinDays=7&search=Window');
    expect(ids(seven)).toEqual([in5]);
    expect(seven.total).toBe(1);
    expect(ids(await list('expiresWithinDays=30&search=Window')).sort()).toEqual([in5, in20].sort());
    expect(ids(await list('expiresWithinDays=60&search=Window')).sort()).toEqual([in5, in20, in50].sort());
    expect(ids(await list('expiresWithinDays=60&phase=GRACE&search=Window'))).toEqual([]);

    const tight = await createPlan({ ...basic, nameEn: 'Tight', maxStaffUsers: 1 });
    const loose = await createPlan({ ...basic, nameEn: 'Loose', maxStaffUsers: 100 });
    await call('post', `/platform/companies/${in5}/subscription/assignments`).send({ planId: tight.id, reason: 'Tight', expectedSequence: 1 }).expect(201);
    await call('post', `/platform/companies/${in20}/subscription/assignments`).send({ planId: loose.id, reason: 'Loose', expectedSequence: 1 }).expect(201);
    expect(ids(await list('nearLimit=true&search=Window'))).toEqual([in5]);
  });

  it('sorts by name, created date and expiry date with companies without an end date last, and keeps Arabic search', async () => {
    const b = await named('Sort B', day(30));
    const a = await named('Sort A', day(10));
    const c = await named('Sort C', null);
    const order = async (query: string) => (await list(`${query}&search=Sort`)).items.map((item) => item.id);
    expect(await order('sort=name&direction=asc')).toEqual([a, b, c]);
    expect(await order('sort=name&direction=desc')).toEqual([c, b, a]);
    expect(await order('sort=expiresAt&direction=asc')).toEqual([a, b, c]);
    expect(await order('sort=expiresAt&direction=desc')).toEqual([b, a, c]);
    expect((await order('sort=createdAt&direction=asc'))).toEqual([b, a, c]);
    expect((await order('sort=createdAt&direction=desc'))).toEqual([c, a, b]);
    const arabic = await named('شركة القدس للتوصيل', null);
    expect((await list('search=' + encodeURIComponent('القدس'))).items.map((item) => item.id)).toContain(arabic);
    await call('get', '/platform/companies?sort=plan').expect(400);
    await call('get', '/platform/companies?expiresWithinDays=14').expect(400);
  });
});
