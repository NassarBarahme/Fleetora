import 'temporal-polyfill/full/global';
import {
  Global,
  Module,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { PrismaModule } from '../src/modules/prisma/prisma.module.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';

/** Runs one statement in a transaction that is always rolled back. */
async function rolledBack(sql: string, values: unknown[]) {
  const db = new pg.Client({
    connectionString: requireDisposableAuthTestDatabase(process.env).url,
  });
  await db.connect();
  try {
    await db.query('BEGIN');
    return await db.query(sql, values);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
}

class SingleRoleMailModule {}
Global()(SingleRoleMailModule);
Module({
  providers: [{ provide: MailService, useValue: {} }],
  exports: [MailService],
})(SingleRoleMailModule);

// Asserts the outcome of migration-fixtures/05-platform-single-role.sql after the full chain.
describe('OD-55 platform single-role migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService, app: INestApplication | undefined;
  const fixtureIds = (rows: { id: string }[]) =>
    rows
      .map((row) => row.id)
      .filter((id) => id.startsWith('od55-'))
      .sort();
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.db.close();
  });
  it('keeps only SUPER_ADMIN invitations, including accepted history of that role only', async () => {
    expect(
      fixtureIds(await prisma.db.orm.public.PlatformInvitation.all()),
    ).toEqual(['od55-invite-super']);
  });
  it('deletes all removed-role staff and grants, and only unreferenced pure platform accounts', async () => {
    expect(fixtureIds(await prisma.db.orm.public.PlatformStaff.all())).toEqual(
      ['od55-staff-retired', 'od55-staff-super'],
    );
    expect(
      fixtureIds(await prisma.db.orm.public.PlatformAdminGrant.all()),
    ).toEqual(['od55-grant-retired', 'od55-grant-super']);
    for (const id of ['od55-manager', 'od55-support']) {
      expect(await prisma.User.where({ id }).first()).toBeNull();
      expect(
        await prisma.db.orm.public.PlatformAdminGrant.where({
          userId: id,
        }).first(),
      ).toBeNull();
    }
  });
  it('keeps, deactivates and signs out referenced pure platform accounts without cascading outside platform tables', async () => {
    for (const id of ['od55-billing', 'od55-notified'])
      expect(await prisma.User.where({ id }).first()).toMatchObject({
        isActive: false,
        refreshToken: null,
        authVersion: 4,
        role: 'PLATFORM_ADMIN',
        companyId: null,
      });
    expect(
      await prisma.db.orm.public.Notification.where({
        id: 'od55-notification',
      }).first(),
    ).toMatchObject({ userId: 'od55-notified', message: 'Retained notification' });
    expect(
      await prisma.db.orm.public.PlatformAdminGrant.where({
        id: 'od55-grant-retired',
      }).first(),
    ).toMatchObject({ status: 'REVOKED', revokedById: 'od55-billing' });
  });
  it('keeps a removed-role staff member who is also a company user as an unchanged company account that can sign in', async () => {
    expect(
      await prisma.User.where({ id: 'od55-company-support' }).first(),
    ).toMatchObject({
      role: 'COMPANY_ADMIN',
      companyId: 'od55-company',
      isActive: true,
      refreshToken: 'company refresh fixture',
      authVersion: 1,
    });
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        SingleRoleMailModule,
        AuthModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(
        new ConfigService({
          ACCESS_TOKEN_SECRET: 'single-role-access-test-secret-at-least-32',
          REFRESH_TOKEN_SECRET: 'single-role-refresh-test-secret-at-least-32',
          FRONTEND_URL: 'https://example.invalid',
          SALT_ROUNDS: 4,
          NODE_ENV: 'test',
        }),
      )
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0, '127.0.0.1');
    const signin = await request(app.getHttpServer())
      .post('/auth/signin')
      .send({
        email: 'od55-company-support@example.invalid',
        password: 'CompanyPass1',
      })
      .expect(200);
    const session = await request(app.getHttpServer())
      .get('/auth/session')
      .auth(signin.body.data.accessToken, { type: 'bearer' })
      .expect(200);
    expect(session.body.data).toMatchObject({
      role: 'COMPANY_ADMIN',
      orgId: 'od55-company',
    });
  });
  it('leaves Super Admin accounts and sessions untouched', async () => {
    expect(await prisma.User.where({ id: 'od55-super' }).first()).toMatchObject(
      {
        isActive: true,
        refreshToken: 'super refresh fixture',
        authVersion: 3,
      },
    );
    expect(
      await prisma.db.orm.public.PlatformAdminGrant.where({
        id: 'od55-grant-super',
      }).first(),
    ).toMatchObject({ status: 'ACTIVE', revokedAt: null });
  });
  it('keeps platform_access_events unchanged', async () => {
    const events = (await prisma.db.orm.public.PlatformAccessEvent.all())
      .filter((event) => event.id.startsWith('od55-'))
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(
      events.map(({ id, actorId, subjectId, action, details }) => ({
        id,
        actorId,
        subjectId,
        action,
        details,
      })),
    ).toEqual([
      {
        id: 'od55-event-accepted',
        actorId: 'od55-support',
        subjectId: 'od55-support',
        action: 'PLATFORM_INVITATION_ACCEPTED',
        details: { role: 'SUPPORT' },
      },
      {
        id: 'od55-event-changed',
        actorId: 'od55-super',
        subjectId: 'od55-manager',
        action: 'PLATFORM_STAFF_CHANGED',
        details: {
          previousRole: 'SUPPORT',
          role: 'COMPANY_MANAGER',
          active: true,
        },
      },
      {
        id: 'od55-event-issued',
        actorId: 'od55-super',
        subjectId: 'od55-invite-support',
        action: 'PLATFORM_INVITATION_ISSUED',
        details: { role: 'SUPPORT' },
      },
    ]);
  });
  it.each(['COMPANY_MANAGER', 'BILLING', 'SUPPORT'])(
    'rejects a %s role in both platform role columns at the database',
    async (role) => {
      guard.assertVerified();
      await expect(
        rolledBack(
          `INSERT INTO platform_invitations (id,email,role,"tokenHash","expiresAt") VALUES ('od55-denied','denied@example.invalid',$1,'od55-denied-hash',now())`,
          [role],
        ),
      ).rejects.toThrow(/platform_invitations_role_check/);
      await expect(
        rolledBack(
          `UPDATE platform_staff SET role = $1 WHERE id = 'od55-staff-super'`,
          [role],
        ),
      ).rejects.toThrow(/platform_staff_role_check/);
    },
  );
});
