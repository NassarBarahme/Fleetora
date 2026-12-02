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
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { PlatformModule } from '../src/modules/platform/platform.module.js';
import { PlatformPlansModule } from '../src/modules/platform-plans/platform-plans.module.js';
import { CompaniesModule } from '../src/modules/companies/companies.module.js';
import { PlatformService } from '../src/modules/platform/platform.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

const mail = {
  sendInvitationEmail: vi.fn(
    async (_input: { to: string; url: string }) => undefined,
  ),
  sendVerificationEmail: vi.fn(async () => undefined),
};
class PlansTestMailModule {}
Global()(PlansTestMailModule);
Module({
  providers: [{ provide: MailService, useValue: mail }],
  exports: [MailService],
})(PlansTestMailModule);

type PlanBody = Record<string, unknown>;
const basic: PlanBody = {
  nameAr: 'الباقة الأساسية',
  nameEn: 'Basic',
  descriptionAr: 'للشركات الصغيرة',
  descriptionEn: 'For small companies',
  maxDrivers: 5,
  maxStaffUsers: 3,
  maxMerchants: 20,
  maxParcelsPerMonth: 1000,
};

describe('OD-17/OD-56..OD-60 platform plan catalogue on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const config = new ConfigService({
    FRONTEND_URL: 'https://example.invalid',
    NODE_ENV: 'test',
    SALT_ROUNDS: 4,
    ACCESS_TOKEN_SECRET: 'plans-access-test-secret-only',
    REFRESH_TOKEN_SECRET: 'plans-refresh-test-secret-only',
  });
  const jwt = new JwtService({ secret: 'plans-access-test-secret-only' });
  const password = 'PlansPass1';
  let prisma: PrismaService,
    app: INestApplication,
    platform: PlatformService,
    owner: string,
    ownerId: string;
  const companies: string[] = [],
    users: string[] = [],
    plans: string[] = [];
  const email = () => `${randomUUID()}@example.invalid`;
  const api = () => request(app.getHttpServer());
  const tokenOf = (url: string) =>
    new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token = owner,
  ) => api()[method](path).auth(token, { type: 'bearer' });
  const login = async (address: string) =>
    (
      await api()
        .post('/auth/signin')
        .send({ email: address, password })
        .expect(200)
    ).body.data.accessToken as string;
  const orm = () => prisma.db.orm.public;

  async function createPlan(body: PlanBody = basic, actor = owner) {
    const response = await call('post', '/platform/plans', actor)
      .send(body)
      .expect(201);
    plans.push(response.body.data.plan.id);
    return response.body.data.plan as {
      id: string;
      versionId: string;
      version: number;
      revision: number;
    };
  }
  const version = (id: string, revision: number, body: PlanBody = basic) =>
    call('post', `/platform/plans/${id}/versions`).send({ ...body, revision });
  const archive = (id: string, revision: number) =>
    call('post', `/platform/plans/${id}/archive`).send({ revision });
  async function legacy() {
    const plan = await orm().PlatformPlan.where({ systemKey: 'LEGACY' }).first();
    if (!plan) throw new Error('Legacy plan missing; run the catalogue migration');
    const first = await orm().PlatformPlanVersion.where({
      planId: plan.id,
      version: 1,
    }).first();
    if (!first) throw new Error('Legacy v1 missing');
    return { plan, version: first };
  }
  async function signup(name = 'Plans company') {
    const address = email();
    const response = await api()
      .post('/auth/signup')
      .send({ name, email: address, password, currency: 'ILS' })
      .expect(201);
    const user = await prisma.User.where({
      id: response.body.data.userId,
    }).first();
    if (!user?.companyId) throw new Error('Missing signup fixture');
    companies.push(user.companyId);
    users.push(user.id);
    await prisma.User.where({ id: user.id }).update({ isEmailVerified: true });
    return { id: user.companyId, userId: user.id, token: await login(address) };
  }
  async function approved() {
    const company = await signup();
    await call('post', `/platform/companies/${company.id}/transitions`)
      .send({ action: 'approve', revision: 1 })
      .expect(201);
    return company;
  }
  async function linkedVersion(companyId: string) {
    return (await prisma.Company.where({ id: companyId }).first())
      ?.platformPlanVersionId;
  }
  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies.splice(0)) {
      await prisma.Company.where({ id: companyId }).update({
        primaryAdminId: null,
      });
      await orm().CompanyAdminInvitation.where({ companyId }).deleteAll();
      await orm().CompanyAccessEvent.where({ companyId }).deleteAll();
      await prisma.User.where({ companyId }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: companyId });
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
    for (const id of users.splice(0))
      await prisma.User.where({ id }).deleteAll();
  }
  async function superAdmin() {
    const address = email();
    const issued = await call('post', '/platform/invitations')
      .send({ email: address })
      .expect(201);
    await api()
      .post('/platform/invitations/accept')
      .send({
        token: tokenOf(issued.body.data.activationUrl),
        name: 'Second Super Admin',
        password,
      })
      .expect(201);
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
        PrismaModule,
        PlansTestMailModule,
        AuthModule,
        PlatformModule,
        PlatformPlansModule,
        CompaniesModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0, '127.0.0.1');
    platform = module.get(PlatformService);
  }, 30000);
  beforeEach(async () => {
    await cleanup();
    mail.sendInvitationEmail.mockClear();
    const address = email();
    await platform.bootstrap(address);
    await api()
      .post('/platform/invitations/accept')
      .send({
        token: tokenOf(mail.sendInvitationEmail.mock.calls.at(-1)![0].url),
        name: 'Owner',
        password,
      })
      .expect(201);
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

  it('OD-55 allows only an active SUPER_ADMIN on every catalogue endpoint and writes nothing otherwise', async () => {
    const plan = await createPlan();
    const company = await approved();
    const second = await superAdmin();
    await call('patch', `/platform/staff/${second.id}`)
      .send({ active: false })
      .expect(200);
    // A company administrator forging platform claims (identity is resolved from persisted state).
    const forged = jwt.sign({
      sub: company.userId,
      role: 'PLATFORM_ADMIN',
      orgId: '',
      typ: 'access',
    });
    const endpoints: [
      'get' | 'post',
      string,
      Record<string, unknown> | undefined,
    ][] = [
      ['get', '/platform/plans', undefined],
      ['get', `/platform/plans/${plan.id}`, undefined],
      ['post', '/platform/plans', basic],
      ['post', `/platform/plans/${plan.id}/versions`, { ...basic, revision: 1 }],
      ['post', `/platform/plans/${plan.id}/archive`, { revision: 1 }],
    ];
    for (const [method, path, body] of endpoints) {
      await api()[method](path).send(body).expect(401);
      await call(method, path, company.token).send(body).expect(403);
      await call(method, path, forged).send(body).expect(403);
      await call(method, path, second.token).send(body).expect(401);
    }
    expect(await orm().PlatformPlan.where({ id: plan.id }).first()).toMatchObject(
      { status: 'ACTIVE', revision: 1, currentVersion: 1 },
    );
    expect(
      await orm().PlatformPlanVersion.where({ planId: plan.id }).all(),
    ).toHaveLength(1);
    expect(
      (await orm().PlatformPlan.where((p) => p.systemKey.isNull()).all()).map(
        (p) => p.id,
      ),
    ).toEqual([plan.id]);
  });

  it('OD-60 creates version 1 with AR/EN names, unlimited empty limits and an audited actor', async () => {
    const response = await call('post', '/platform/plans')
      .send({ ...basic, descriptionAr: '  ', maxMerchants: null })
      .expect(201);
    const plan = response.body.data.plan;
    plans.push(plan.id);
    expect(plan).toMatchObject({
      status: 'ACTIVE',
      legacy: false,
      revision: 1,
      version: 1,
      nameAr: 'الباقة الأساسية',
      nameEn: 'Basic',
      descriptionAr: null,
      descriptionEn: 'For small companies',
      maxDrivers: 5,
      maxStaffUsers: 3,
      maxMerchants: null,
      maxParcelsPerMonth: 1000,
    });
    const events = await orm().PlatformPlanEvent.where({ planId: plan.id }).all();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorId: ownerId,
      action: 'PLAN_CREATED',
      versionId: plan.versionId,
    });
    await call('get', `/platform/plans/${plan.id}`)
      .expect(200)
      .expect((r) => {
        expect(r.body.data.plan.id).toBe(plan.id);
        expect(r.body.data.versions).toHaveLength(1);
      });
  });

  it('OD-60 editing creates a new version and companies linked to the old version keep it', async () => {
    const plan = await createPlan();
    const company = await signup();
    await prisma.Company.where({ id: company.id }).update({
      platformPlanVersionId: plan.versionId,
    });
    const edited = await version(plan.id, 1, {
      ...basic,
      nameEn: 'Basic plus',
      maxDrivers: null,
    }).expect(201);
    const next = edited.body.data.plan;
    expect(next).toMatchObject({
      id: plan.id,
      version: 2,
      revision: 2,
      nameEn: 'Basic plus',
      maxDrivers: null,
    });
    expect(next.versionId).not.toBe(plan.versionId);
    expect(
      await orm().PlatformPlanVersion.where({ id: plan.versionId }).first(),
    ).toMatchObject({ version: 1, nameEn: 'Basic', maxDrivers: 5 });
    expect(await linkedVersion(company.id)).toBe(plan.versionId);
    const details = await call('get', `/platform/plans/${plan.id}`).expect(200);
    expect(
      details.body.data.versions.map((v: { version: number }) => v.version),
    ).toEqual([2, 1]);
    expect(
      (await orm().PlatformPlanEvent.where({ planId: plan.id }).all())
        .map((e) => e.action)
        .sort(),
    ).toEqual(['PLAN_CREATED', 'PLAN_VERSIONED']);
    await version(plan.id, 1).expect(409);
  });

  it('OD-60 concurrent edits on the same revision: exactly one version is created', async () => {
    const plan = await createPlan();
    const results = await Promise.all([
      version(plan.id, 1, { ...basic, nameEn: 'First' }),
      version(plan.id, 1, { ...basic, nameEn: 'Second' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await orm().PlatformPlanVersion.where({ planId: plan.id }).all(),
    ).toHaveLength(2);
    expect(await orm().PlatformPlan.where({ id: plan.id }).first()).toMatchObject(
      { revision: 2, currentVersion: 2 },
    );
  });

  it('OD-60 concurrent archive and edit are serialized; the loser gets 409', async () => {
    const plan = await createPlan();
    const [archived, edited] = await Promise.all([
      archive(plan.id, 1),
      version(plan.id, 1),
    ]);
    expect([archived.status, edited.status].sort()).toEqual([201, 409]);
    const stored = await orm().PlatformPlan.where({ id: plan.id }).first();
    const versions = await orm().PlatformPlanVersion.where({
      planId: plan.id,
    }).all();
    if (archived.status === 201) {
      expect(stored).toMatchObject({ status: 'ARCHIVED', currentVersion: 1 });
      expect(versions).toHaveLength(1);
    } else {
      expect(stored).toMatchObject({ status: 'ACTIVE', currentVersion: 2 });
      expect(versions).toHaveLength(2);
    }
  });

  it('OD-60 archived plans are read-only, behind a status filter, and keep existing links', async () => {
    const plan = await createPlan();
    const company = await signup();
    await prisma.Company.where({ id: company.id }).update({
      platformPlanVersionId: plan.versionId,
    });
    const archived = await archive(plan.id, 1).expect(201);
    expect(archived.body.data.plan).toMatchObject({
      status: 'ARCHIVED',
      revision: 2,
      version: 1,
    });
    const ids = async (query: string) =>
      (await call('get', `/platform/plans${query}`).expect(200)).body.data.items.map(
        (p: { id: string }) => p.id,
      );
    expect(await ids('')).not.toContain(plan.id);
    expect(await ids('?status=ACTIVE')).not.toContain(plan.id);
    expect(await ids('?status=ARCHIVED')).toEqual([plan.id]);
    expect(await ids('?status=ALL')).toContain(plan.id);
    await version(plan.id, 2)
      .expect(409)
      .expect((r) => expect(r.body.message).toBe('Archived plans are read-only'));
    await archive(plan.id, 2).expect(409);
    expect(await linkedVersion(company.id)).toBe(plan.versionId);
    const fresh = await signup();
    expect(await linkedVersion(fresh.id)).toBe((await legacy()).version.id);
    expect(
      (await orm().PlatformPlanEvent.where({ planId: plan.id }).all()).map(
        (e) => e.action,
      ),
    ).toContain('PLAN_ARCHIVED');
  });

  it('OD-58 Legacy is listed as unlimited and locked against new versions and archive', async () => {
    const { plan, version: first } = await legacy();
    const listed = (
      await call('get', '/platform/plans').expect(200)
    ).body.data.items.find((p: { id: string }) => p.id === plan.id);
    expect(listed).toMatchObject({
      legacy: true,
      status: 'ACTIVE',
      version: 1,
      versionId: first.id,
      maxDrivers: null,
      maxStaffUsers: null,
      maxMerchants: null,
      maxParcelsPerMonth: null,
    });
    await version(plan.id, plan.revision)
      .expect(409)
      .expect((r) => expect(r.body.message).toBe('Legacy plan is locked'));
    await archive(plan.id, plan.revision)
      .expect(409)
      .expect((r) => expect(r.body.message).toBe('Legacy plan is locked'));
    expect(
      await orm().PlatformPlanVersion.where({ planId: plan.id }).all(),
    ).toHaveLength(1);
    expect(await orm().PlatformPlan.where({ id: plan.id }).first()).toMatchObject(
      { status: 'ACTIVE', revision: plan.revision, currentVersion: 1 },
    );
  });

  it('OD-60 rejects invalid or protected input without writing', async () => {
    const plan = await createPlan();
    for (const body of [
      { ...basic, maxDrivers: -1 },
      { ...basic, maxParcelsPerMonth: 2.5 },
      { ...basic, nameAr: '' },
      { nameEn: 'Only English' },
      { ...basic, systemKey: 'LEGACY' },
      { ...basic, status: 'ARCHIVED' },
    ])
      await call('post', '/platform/plans').send(body).expect(400);
    await version(plan.id, 1, { ...basic, maxMerchants: -5 }).expect(400);
    await call('post', `/platform/plans/${plan.id}/versions`)
      .send(basic)
      .expect(400);
    await call('get', '/platform/plans?status=LEGACY').expect(400);
    await call('get', '/platform/plans/not-a-uuid').expect(400);
    await call('get', `/platform/plans/${randomUUID()}`).expect(404);
    await version(randomUUID(), 1).expect(404);
    expect(
      (await orm().PlatformPlan.where((p) => p.systemKey.isNull()).all()).map(
        (p) => p.id,
      ),
    ).toEqual([plan.id]);
    expect(
      await orm().PlatformPlanVersion.where({ planId: plan.id }).all(),
    ).toHaveLength(1);
  });

  it('OD-57 links signup, platform-created and approved unlinked companies to Legacy v1', async () => {
    const { version: legacyV1 } = await legacy();
    const company = await signup();
    expect(await linkedVersion(company.id)).toBe(legacyV1.id);
    const created = await call('post', '/platform/companies')
      .send({
        name: 'Platform created',
        currency: 'ILS',
        adminName: 'Primary admin',
        adminEmail: email(),
      })
      .expect(201);
    companies.push(created.body.data.company.id);
    expect(await linkedVersion(created.body.data.company.id)).toBe(legacyV1.id);
    const unlinked = await signup('Unlinked fixture');
    await prisma.Company.where({ id: unlinked.id }).update({
      platformPlanVersionId: null,
    });
    await call('post', `/platform/companies/${unlinked.id}/transitions`)
      .send({ action: 'approve', revision: 1 })
      .expect(201);
    expect(await linkedVersion(unlinked.id)).toBe(legacyV1.id);
  });

  it('OD-56 company responses show the linked plan name only, never the deprecated enum', async () => {
    const company = await approved();
    const expected = { nameAr: 'الباقة القديمة', nameEn: 'Legacy', version: 1 };
    const list = await call('get', '/platform/companies').expect(200);
    const item = list.body.data.items.find(
      (c: { id: string }) => c.id === company.id,
    );
    expect(item).not.toHaveProperty('plan');
    expect(item.platformPlan).toEqual(expected);
    const details = await call(
      'get',
      `/platform/companies/${company.id}`,
    ).expect(200);
    expect(details.body.data.company).not.toHaveProperty('plan');
    expect(details.body.data.company.platformPlan).toEqual(expected);
    const profile = await call('get', '/company/profile', company.token)
      .set('X-Fleetora-Company-Context', company.id)
      .expect(200);
    expect(profile.body.data.company).not.toHaveProperty('plan');
    expect(profile.body.data.company.platformPlan).toEqual(expected);
    await call('patch', '/company/profile', company.token)
      .set('X-Fleetora-Company-Context', company.id)
      .send({ revision: 2, name: 'Attempt', platformPlanVersionId: randomUUID() })
      .expect(400);
    await call('get', '/platform/plans', company.token).expect(403);
  });
});
