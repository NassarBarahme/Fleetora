import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { Global, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { PlatformModule } from '../src/modules/platform/platform.module.js';
import { PlatformPlansModule } from '../src/modules/platform-plans/platform-plans.module.js';
import { PlatformAuditModule } from '../src/modules/platform-audit/platform-audit.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { PlatformService } from '../src/modules/platform/platform.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import { subscriptionToday } from '../src/modules/platform-plans/subscription-policy.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteAllPlatformIdentityRows } from './platform-identity-cleanup.js';

const mail = {
  sendInvitationEmail: vi.fn(async (_input: { to: string; url: string }) => undefined),
  sendVerificationEmail: vi.fn(async () => undefined),
};
class SettingsTestMailModule {}
Global()(SettingsTestMailModule);
Module({ providers: [{ provide: MailService, useValue: mail }], exports: [MailService] })(SettingsTestMailModule);

describe('OD-95/OD-96/OD-98/OD-99 grace setting, session phase and platform phase display on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const secret = 'settings-access-test-secret-only';
  const config = new ConfigService({
    FRONTEND_URL: 'https://example.invalid',
    NODE_ENV: 'test',
    SALT_ROUNDS: 4,
    ACCESS_TOKEN_SECRET: secret,
    REFRESH_TOKEN_SECRET: 'settings-refresh-test-secret-only',
  });
  const jwt = new JwtService({ secret });
  const password = 'SettingsPass1';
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
  const shift = (days: number) => Temporal.PlainDate.from(subscriptionToday()).add({ days }).toString();

  async function signup(name = 'Settings company') {
    const address = email();
    const response = await api().post('/auth/signup').send({ name, email: address, password, currency: 'JOD' }).expect(201);
    const user = await prisma.User.where({ id: response.body.data.userId }).first();
    if (!user?.companyId) throw new Error('Missing signup fixture');
    companies.push(user.companyId);
    users.push(user.id);
    await prisma.User.where({ id: user.id }).update({ isEmailVerified: true });
    await call('post', `/platform/companies/${user.companyId}/transitions`).send({ action: 'approve', revision: 1 }).expect(201);
    return { id: user.companyId, userId: user.id, token: await login(address) };
  }
  /** A current assignment ending on `endsOn`, recorded directly (OD-65 allows only today-starting assignments). */
  async function endOn(companyId: string, endsOn: string | null) {
    const plan = await orm().PlatformPlan.create({});
    plans.push(plan.id);
    const version = await orm().PlatformPlanVersion.create({
      planId: plan.id, version: 1, nameAr: 'باقة', nameEn: 'Fixture plan',
      maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null,
    });
    const last = await orm().CompanyPlanAssignment.where({ companyId }).orderBy((a) => a.sequence.desc()).first();
    await orm().CompanyPlanAssignment.create({
      companyId, sequence: (last?.sequence ?? 0) + 1, planVersionId: version.id, previousVersionId: last?.planVersionId ?? null,
      startsOn: endsOn && endsOn < subscriptionToday() ? Temporal.PlainDate.from(endsOn).subtract({ days: 30 }).toString() : subscriptionToday(),
      endsOn, reason: 'Fixture', actorId: ownerId,
    });
    await prisma.Company.where({ id: companyId }).update({ platformPlanVersionId: version.id });
  }
  async function cleanup() {
    guard.assertVerified();
    await orm().PlatformSetting.where({ id: 'PLATFORM' }).deleteAll();
    for (const companyId of companies.splice(0)) {
      await prisma.Company.where({ id: companyId }).update({ primaryAdminId: null });
      await orm().CompanyAdminInvitation.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await orm().CompanyPlanAssignment.where({ companyId }).deleteAll();
      await prisma.User.where({ companyId }).deleteAll();
      await prisma.Company.where({ id: companyId }).delete();
    }
    for (const planId of plans.splice(0)) {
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
        PrismaModule, SettingsTestMailModule, AuthModule, PlatformModule, PlatformPlansModule, PlatformAuditModule, CompaniesModule,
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
  afterEach(async () => {
    await orm().PlatformSetting.where({ id: 'PLATFORM' }).deleteAll();
  });
  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('OD-96: SUPER_ADMIN reads the 7-day default and saves a new grace length with an optimistic revision', async () => {
    expect((await call('get', '/platform/settings').expect(200)).body.data).toEqual({ graceDays: 7, revision: 0 });
    expect((await call('patch', '/platform/settings').send({ graceDays: 10, revision: 0 }).expect(200)).body.data)
      .toEqual({ graceDays: 10, revision: 1 });
    expect((await call('get', '/platform/settings').expect(200)).body.data).toEqual({ graceDays: 10, revision: 1 });
    // A stale editor is refused and changes nothing.
    await call('patch', '/platform/settings').send({ graceDays: 3, revision: 0 }).expect(409);
    expect((await call('patch', '/platform/settings').send({ graceDays: 0, revision: 1 }).expect(200)).body.data)
      .toEqual({ graceDays: 0, revision: 2 });
    expect(await orm().PlatformSetting.where({ id: 'PLATFORM' }).first()).toMatchObject({ graceDays: 0, revision: 2 });
  });

  it('OD-96: whole days 0–90 only; unknown fields are rejected', async () => {
    for (const graceDays of [-1, 91, 1.5, '7', null])
      await call('patch', '/platform/settings').send({ graceDays, revision: 0 }).expect(400);
    await call('patch', '/platform/settings').send({ graceDays: 5, revision: 0, id: 'OTHER' }).expect(400);
    expect(await orm().PlatformSetting.where({ id: 'PLATFORM' }).first()).toBeNull();
  });

  it('OD-55: only an active SUPER_ADMIN may read or change the setting', async () => {
    const company = await signup();
    await api().get('/platform/settings').expect(401);
    await api().patch('/platform/settings').send({ graceDays: 1, revision: 0 }).expect(401);
    await call('get', '/platform/settings', company.token).expect(403);
    await call('patch', '/platform/settings', company.token).send({ graceDays: 1, revision: 0 }).expect(403);
    const forged = jwt.sign({ sub: company.userId, role: 'PLATFORM_ADMIN', orgId: '', typ: 'access' });
    await call('patch', '/platform/settings', forged).send({ graceDays: 1, revision: 0 }).expect(403);
    expect(await orm().PlatformSetting.where({ id: 'PLATFORM' }).first()).toBeNull();
  });

  it('OD-96/OD-80: each change is in the platform audit log under Settings with from → to and the actor', async () => {
    await call('patch', '/platform/settings').send({ graceDays: 14, revision: 0 }).expect(200);
    await call('patch', '/platform/settings').send({ graceDays: 3, revision: 1 }).expect(200);
    const page = (await call('get', '/platform/audit?type=SETTINGS').expect(200)).body.data;
    expect(page.total).toBe(2);
    expect(page.items.map((entry: { details: unknown }) => entry.details)).toEqual([
      { graceDays: { from: 14, to: 3 } },
      { graceDays: { from: 7, to: 14 } },
    ]);
    expect(page.items[0]).toMatchObject({ type: 'SETTINGS', action: 'GRACE_DAYS_CHANGED', actor: { id: ownerId, name: 'Owner' }, company: null });
  });

  it('OD-98: the session carries the phase and dates for company users and never fails in READ_ONLY', async () => {
    const company = await signup();
    expect((await call('get', '/auth/session', company.token).expect(200)).body.data.company.subscription)
      .toEqual({ phase: 'ACTIVE', endsOn: null, graceEndsOn: null, readOnlySince: null });
    await endOn(company.id, shift(-2));
    expect((await call('get', '/auth/session', company.token).expect(200)).body.data.company.subscription)
      .toEqual({ phase: 'GRACE', endsOn: shift(-2), graceEndsOn: shift(5), readOnlySince: shift(6) });
    await endOn(company.id, shift(-30));
    expect((await call('get', '/auth/session', company.token).expect(200)).body.data.company.subscription)
      .toEqual({ phase: 'READ_ONLY', endsOn: shift(-30), graceEndsOn: shift(-23), readOnlySince: shift(-22) });
  });

  it('OD-98/OD-91: a merchant user session carries the phase only, without plan dates', async () => {
    const company = await signup();
    await endOn(company.id, shift(-30));
    const merchantUser = await prisma.User.create({
      companyId: company.id, fullName: 'Fixture merchant user', email: email(),
      password: 'Not a production login', role: 'MERCHANT', isEmailVerified: true,
    });
    users.push(merchantUser.id);
    const token = jwt.sign({ sub: merchantUser.id, role: 'MERCHANT', orgId: company.id, email: merchantUser.email, typ: 'access' });
    const session = (await call('get', '/auth/session', token).expect(200)).body.data;
    expect(session.company.subscription).toEqual({ phase: 'READ_ONLY' });
  });

  it('OD-99: the platform list, details and Subscription tab show the phase consistently', async () => {
    const active = await signup('Active company');
    const grace = await signup('Grace company');
    const readOnly = await signup('Read-only company');
    await endOn(grace.id, shift(-1));
    await endOn(readOnly.id, shift(-8));
    const items = (await call('get', '/platform/companies?pageSize=100').expect(200)).body.data.items as { id: string; subscriptionPhase: string }[];
    const phaseOf = (id: string) => items.find((item) => item.id === id)?.subscriptionPhase;
    expect([phaseOf(active.id), phaseOf(grace.id), phaseOf(readOnly.id)]).toEqual(['ACTIVE', 'GRACE', 'READ_ONLY']);
    expect((await call('get', `/platform/companies/${readOnly.id}`).expect(200)).body.data.company.subscriptionPhase).toBe('READ_ONLY');
    const current = (await call('get', `/platform/companies/${grace.id}/subscription`).expect(200)).body.data.current;
    expect(current).toMatchObject({ endsOn: shift(-1), ended: true, phase: 'GRACE', graceEndsOn: shift(6), readOnlySince: shift(7) });
    // A grace length change applies to every company at once.
    await call('patch', '/platform/settings').send({ graceDays: 0, revision: 0 }).expect(200);
    expect((await call('get', `/platform/companies/${grace.id}/subscription`).expect(200)).body.data.current.phase).toBe('READ_ONLY');
  });
});
