/**
 * OD-82 characterization: every company access call site keeps today's exact
 * denial (status + message, or sentinel return) for PENDING, REJECTED and
 * SUSPENDED companies, lets ACTIVE companies through, rejects a stale company
 * access version where it is checked today, and keeps tenants apart.
 */
import { ConflictException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ConfigService } from '@nestjs/config';
import postgres from '@prisma/orm-postgres/runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '../../prisma/generated/contract.d';
import contractJson from '../../prisma/generated/contract.json' with { type: 'json' };
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { AccessTokenStrategy } from '../auth/strategies/access-token.strategy.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { COMPANY_STATUS_ALLOWED } from '../auth/decorators/company-status.decorator.js';
import { ParcelStore } from '../parcels/parcel-store.js';
import { lockedFleetWrite } from '../vehicles/vehicles.repository.js';
import { FleetRepository } from '../fleet/fleet.repository.js';
import { DriverTelemetryService } from '../fleet/driver-telemetry.service.js';
import type { FleetEvents } from '../fleet/fleet-events.js';
import { FleetTicketsService } from '../fleet/fleet-tickets.service.js';
import { MerchantAccessRepository } from '../merchant-access/merchant-access.repository.js';
import { MerchantAccessService } from '../merchant-access/merchant-access.service.js';
import type { MailService } from '../mail/mail.service.js';
import { MerchantPortalStore } from '../merchant-portal/merchant-portal.store.js';
import { StaffRepository } from '../staff/staff.repository.js';
import { DriverIdentityRepository } from '../drivers/driver-identity.repository.js';
import { CompaniesRepository } from './companies.repository.js';
import { OnboardingRepository } from '../onboarding/onboarding.repository.js';
import type { PlatformRepository } from '../platform/platform.repository.js';

const raw = postgres<Contract>({ contractJson }).raw;
const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY = '22222222-2222-4222-8222-222222222222';
const WORKER_ID = '33333333-3333-4333-8333-333333333333';
const DENIED = ['PENDING', 'REJECTED', 'SUSPENDED'] as const;
type State = (typeof DENIED)[number] | 'ACTIVE';

function company(state: State, accessVersion = 0) {
  return {
    id: COMPANY_ID,
    name: 'Company A',
    phone: null,
    address: null,
    approvalStatus: state === 'SUSPENDED' ? 'ACTIVE' : state,
    suspended: state === 'SUSPENDED',
    rejectionReason: null,
    currency: 'ILS',
    platformPlanVersionId: null,
    primaryAdminId: 'admin',
    revision: 0,
    accessVersion,
    createdAt: 'created',
    updatedAt: 'updated',
  };
}

type Rows = Record<string, unknown>;
/** Chainable fake ORM; `first()` returns the row configured for the model. */
function fakeDb(rows: Rows, updates: Rows = {}) {
  const locks: string[] = [];
  const query = (model: string) => {
    const q = {
      where: () => q,
      select: () => q,
      include: () => q,
      orderBy: () => q,
      limit: () => q,
      first: async () => rows[model] ?? null,
      all: async () => [],
      update: async () => (model in updates ? updates[model] : (rows[model] ?? null)),
      create: async (data: object) => ({ id: 'created', ...data }),
    };
    return q;
  };
  const orm = new Proxy({}, { get: (_t, model: string) => query(model) });
  const tx = {
    async execute(plan: { ast: unknown }) {
      locks.push(JSON.stringify(plan.ast));
      return 1;
    },
    orm: { public: orm },
  };
  const db = {
    raw,
    orm: { public: orm },
    transaction: async (operation: (t: typeof tx) => unknown) => operation(tx),
  };
  // Model getters (prisma.Company, prisma.User) read outside a transaction.
  const prisma = new Proxy(
    {},
    { get: (_t, key: string) => (key === 'db' ? db : query(key)) },
  ) as unknown as PrismaService;
  return { prisma, locks, orm };
}

const admin = (orgId = COMPANY_ID): TokenPayload => ({
  sub: 'admin',
  email: 'admin@example.invalid',
  role: 'COMPANY_ADMIN',
  orgId,
  companyVersion: 0,
});
const adminUser = (companyId = COMPANY_ID) => ({
  id: 'admin',
  role: 'COMPANY_ADMIN',
  companyId,
  isActive: true,
  isEmailVerified: true,
  email: 'admin@example.invalid',
});
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => ({ resolved: true }),
    (error: { status?: number; message?: string }) => ({
      status: error.status,
      message: error.message,
    }),
  );

// The wrappers under test, with the operation each call site declares.
const call = {
  parcelWrite: (store: ParcelStore, actor: TokenPayload, effect: () => Promise<unknown>) =>
    store.write(actor, 'manageParcels', 'inflight', effect),
  fleetWrite: (prisma: PrismaService, actor: TokenPayload, effect: () => Promise<unknown>) =>
    lockedFleetWrite(prisma, actor, 'write.other', effect, 'manageVehicles'),
  merchantTransaction: (repository: MerchantAccessRepository, effect: () => Promise<unknown>) =>
    repository.transaction(COMPANY_ID, 'write.other', effect),
  portalWrite: (store: MerchantPortalStore, effect: () => Promise<unknown>) =>
    store.write({ sub: 'merchant-user', companyVersion: 0 } as TokenPayload, 'PARCEL_CREATE', 'parcel.create', effect),
};

describe('company access call sites keep their responses (OD-82)', () => {
  let effects: number;
  beforeEach(() => {
    effects = 0;
  });
  const effect = async () => {
    effects++;
    return 'done';
  };

  describe('ParcelStore.write', () => {
    const setup = (state: State, version = 0, userCompany = COMPANY_ID) =>
      new ParcelStore(fakeDb({ User: adminUser(userCompany), Company: company(state, version) }).prisma);
    it.each(DENIED)('denies %s with 401 Unauthorized', async (state) => {
      expect(await failure(call.parcelWrite(setup(state), admin(), effect))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(effects).toBe(0);
    });
    it('allows ACTIVE', async () => {
      await expect(call.parcelWrite(setup('ACTIVE'), admin(), effect)).resolves.toBe('done');
    });
    it('denies a stale company access version', async () => {
      expect(await failure(call.parcelWrite(setup('ACTIVE', 1), admin(), effect))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('denies a cross-tenant actor', async () => {
      expect(await failure(call.parcelWrite(setup('ACTIVE', 0, OTHER_COMPANY), admin(), effect))).toEqual({ status: 403, message: 'Session context changed' });
      expect(effects).toBe(0);
    });
    it.each(DENIED)('decides from the database, not the token: a token saying ACTIVE is denied when the company is %s', async (state) => {
      const stale = { ...admin(), companyStatus: 'ACTIVE' as const };
      expect(await failure(call.parcelWrite(setup(state), stale, effect))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(call.fleetWrite(fakeDb({ User: adminUser(), Company: company(state) }).prisma, stale, effect))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(effects).toBe(0);
    });
  });

  describe('lockedFleetWrite (vehicles, warehouses, drivers, staff, driver identity)', () => {
    const setup = (state: State, version = 0, userCompany = COMPANY_ID) =>
      fakeDb({ User: adminUser(userCompany), Company: company(state, version) });
    it.each(DENIED)('denies %s with 401 Unauthorized', async (state) => {
      expect(await failure(call.fleetWrite(setup(state).prisma, admin(), effect))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(effects).toBe(0);
    });
    it('allows ACTIVE and locks company before actor', async () => {
      const db = setup('ACTIVE');
      await expect(call.fleetWrite(db.prisma, admin(), effect)).resolves.toBe('done');
      expect(db.locks[0]).toContain('companies');
      expect(db.locks[1]).toContain('users');
    });
    it('denies a stale company access version', async () => {
      expect(await failure(call.fleetWrite(setup('ACTIVE', 1).prisma, admin(), effect))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('denies a cross-tenant actor', async () => {
      expect(await failure(call.fleetWrite(setup('ACTIVE', 0, OTHER_COMPANY).prisma, admin(), effect))).toEqual({ status: 403, message: 'Session context changed' });
    });
  });

  describe('FleetRepository.admin', () => {
    const setup = (state: State, version = 0, userCompany = COMPANY_ID) => {
      const db = fakeDb({ User: adminUser(userCompany), Company: company(state, version) });
      return { db, repository: new FleetRepository(db.prisma) };
    };
    const input = { latitude: 31.9, longitude: 35.2, expectedRevision: 0 };
    it.each(DENIED)('denies %s reads and writes with 401 Unauthorized', async (state) => {
      const { repository } = setup(state);
      expect(await failure(repository.headquarters(admin()))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(repository.saveHeadquarters(admin(), input))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('allows ACTIVE reads under a shared company lock', async () => {
      const { db, repository } = setup('ACTIVE');
      await expect(repository.headquarters(admin())).resolves.toEqual({ companyId: COMPANY_ID, headquarters: null });
      expect(db.locks[0]).toContain('companies');
      expect(db.locks[0]).toContain('FOR SHARE');
    });
    it('denies a stale company access version', async () => {
      expect(await failure(setup('ACTIVE', 1).repository.headquarters(admin()))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('denies a cross-tenant actor', async () => {
      expect(await failure(setup('ACTIVE', 0, OTHER_COMPANY).repository.headquarters(admin()))).toEqual({ status: 403, message: 'Session context changed' });
    });
  });

  describe('DriverTelemetryService (driver location writes)', () => {
    const setup = (state: State, recheckCompany = COMPANY_ID, version = 0) => {
      const db = fakeDb({ Company: company(state, version), Worker: null });
      const verify = vi
        .fn()
        .mockResolvedValueOnce({ kind: 'driver', workerId: WORKER_ID, companyId: COMPANY_ID, companyVersion: 0 })
        .mockResolvedValue({ kind: 'driver', workerId: WORKER_ID, companyId: recheckCompany, companyVersion: 0 });
      const repository = { prisma: db.prisma, available: <T>(op: () => Promise<T>) => op() } as unknown as FleetRepository;
      return new DriverTelemetryService(repository, {} as FleetEvents, { verify });
    };
    const start = (service: DriverTelemetryService) =>
      failure(service.startSharing('proof', { consent: true, expectedRevision: 0 }));
    it.each(DENIED)('denies %s with 401 Unauthorized', async (state) => {
      expect(await start(setup(state))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('lets ACTIVE through to the driver lookup', async () => {
      expect(await start(setup('ACTIVE'))).toEqual({ status: 404, message: 'Driver not found' });
    });
    it('denies a driver whose verified company changed (cross-tenant)', async () => {
      expect(await start(setup('ACTIVE', OTHER_COMPANY))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('denies a stale company access version inside the write transaction with 401 Unauthorized (OD-83)', async () => {
      expect(await start(setup('ACTIVE', COMPANY_ID, 1))).toEqual({ status: 401, message: 'Unauthorized' });
    });
  });

  describe('FleetTicketsService.validateActor (live tracking sockets)', () => {
    const setup = (state: State, version = 0, companyId = COMPANY_ID) =>
      new FleetTicketsService({
        findSessionContextById: vi.fn().mockResolvedValue({
          ...adminUser(),
          company: { ...company(state, version), id: companyId },
        }),
      } as unknown as Pick<AuthRepository, 'findSessionContextById'>);
    it.each(DENIED)('denies %s with 403 Fleet tracking access denied', async (state) => {
      expect(await failure(setup(state).validateActor(admin()))).toEqual({ status: 403, message: 'Fleet tracking access denied' });
    });
    it('allows ACTIVE', async () => {
      await expect(setup('ACTIVE').validateActor(admin())).resolves.toMatchObject({ orgId: COMPANY_ID });
    });
    it('denies a stale company access version', async () => {
      expect(await failure(setup('ACTIVE', 1).validateActor(admin()))).toEqual({ status: 403, message: 'Fleet tracking access denied' });
    });
    it('denies a cross-tenant company', async () => {
      expect(await failure(setup('ACTIVE', 0, OTHER_COMPANY).validateActor(admin()))).toEqual({ status: 403, message: 'Fleet tracking access denied' });
    });
  });

  describe('merchant access (repository transaction, resolve, admin) and merchant portal store', () => {
    const config = {
      get: (key: string) => (key === 'SALT_ROUNDS' ? 4 : key === 'FRONTEND_URL' ? 'https://app.fleetora.test' : undefined),
    } as unknown as ConfigService;
    const setup = (state: State, version = 0, userRow: object = { id: 'merchant-user', role: 'MERCHANT', companyId: COMPANY_ID, isActive: true, isEmailVerified: true }) => {
      const db = fakeDb({
        User: userRow,
        Company: company(state, version),
        MerchantMembership: { id: 'm', userId: 'merchant-user', companyId: COMPANY_ID, merchantId: 'merchant', role: 'OWNER', status: 'ACTIVE', permissions: [] },
        Merchant: { id: 'merchant', companyId: COMPANY_ID, active: true, activationStatus: 'ACTIVE' },
      });
      const repository = new MerchantAccessRepository(db.prisma);
      const service = new MerchantAccessService(repository, config, {} as MailService);
      return { repository, service, store: new MerchantPortalStore(db.prisma, service) };
    };
    const merchantActor = { sub: 'merchant-user', companyVersion: 0 };
    it.each(DENIED)('denies %s on every merchant access path with its current response', async (state) => {
      const { repository, service, store } = setup(state);
      expect(await failure(call.merchantTransaction(repository, effect))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(service.resolve(merchantActor, 'PARCEL_VIEW'))).toEqual({ status: 403, message: 'Merchant or company is inactive' });
      expect(await failure(call.portalWrite(store, effect))).toEqual({ status: 403, message: 'Merchant or company is inactive' });
      const adminPath = setup(state, 0, adminUser());
      expect(await failure(adminPath.service.invitations({ sub: 'admin', companyVersion: 0 }, 'merchant'))).toEqual({ status: 403, message: 'Company is inactive' });
      expect(effects).toBe(0);
    });
    it('allows ACTIVE on every merchant access path', async () => {
      const { repository, service, store } = setup('ACTIVE');
      await expect(call.merchantTransaction(repository, effect)).resolves.toBe('done');
      await expect(service.resolve(merchantActor, 'PARCEL_VIEW')).resolves.toMatchObject({ companyId: COMPANY_ID });
      await expect(call.portalWrite(store, effect)).resolves.toBe('done');
      const adminPath = setup('ACTIVE', 0, adminUser());
      adminPath.service = new MerchantAccessService(
        new MerchantAccessRepository(fakeDb({ User: adminUser(), Company: company('ACTIVE') }).prisma),
        config,
        {} as MailService,
      );
      expect(await failure(adminPath.service.invitations({ sub: 'admin', companyVersion: 0 }, 'merchant'))).toEqual({ status: 404, message: 'Merchant not found' });
    });
    it('denies a stale company access version on resolve, admin and the repository transaction (OD-83)', async () => {
      const { repository, service } = setup('ACTIVE', 1);
      expect(await failure(service.resolve(merchantActor, 'PARCEL_VIEW'))).toEqual({ status: 403, message: 'Merchant or company is inactive' });
      // OD-83: the transaction compares the signed version under the company lock and keeps the caller's 403.
      expect(await failure(repository.transaction(COMPANY_ID, 'write.other', effect, { tokenVersion: 0, staleMessage: 'Company is inactive' }))).toEqual({ status: 403, message: 'Company is inactive' });
      await expect(repository.transaction(COMPANY_ID, 'write.other', effect, { tokenVersion: 1, staleMessage: 'Company is inactive' })).resolves.toBe('done');
      const adminPath = setup('ACTIVE', 1, adminUser());
      expect(await failure(adminPath.service.invitations({ sub: 'admin', companyVersion: 0 }, 'merchant'))).toEqual({ status: 403, message: 'Company is inactive' });
    });
  });

  describe('StaffRepository.accept', () => {
    const invitation = { id: 'inv', companyId: COMPANY_ID, email: 'new@example.invalid', role: 'DISPATCHER', acceptedAt: null, revokedAt: null, expiresAt: { epochMilliseconds: 0 } };
    const setup = (state: State) =>
      new StaffRepository(fakeDb({ Company: company(state), StaffInvitation: null, User: { id: 'taken' } }).prisma);
    it.each(DENIED)('returns null for %s', async (state) => {
      await expect(setup(state).accept('inv', COMPANY_ID, 'hash', { fullName: 'N', passwordHash: 'h' })).resolves.toBeNull();
    });
    it('lets ACTIVE through to the invitation lookup', async () => {
      const db = fakeDb({ Company: company('ACTIVE'), StaffInvitation: null });
      await expect(new StaffRepository(db.prisma).accept('inv', COMPANY_ID, 'hash', { fullName: 'N', passwordHash: 'h' })).resolves.toBeNull();
      expect(db.locks.length).toBeGreaterThan(1);
      expect(invitation.id).toBe('inv');
    });
  });

  describe('DriverIdentityRepository (activation and driver sessions)', () => {
    const credential = { id: 'acc', companyId: COMPANY_ID, phone: '+970599000000', userId: 'driver', user: { password: 'p', authVersion: 0 } };
    const setup = (state: State, extra: Rows = {}) =>
      new DriverIdentityRepository(fakeDb({
        Company: company(state),
        DriverInvitation: { id: 'inv', companyId: COMPANY_ID, workerId: WORKER_ID, acceptedAt: 'used', revokedAt: null },
        Worker: { id: WORKER_ID, companyId: COMPANY_ID },
        DriverAccount: { id: 'acc', workerId: WORKER_ID },
        User: { id: 'driver', isActive: true, isEmailVerified: true, password: 'p', authVersion: 0 },
        ...extra,
      }).prisma);
    const issue = async () => {
      throw new ConflictException('issued');
    };
    it.each(DENIED)('denies %s activation as INVALID and sessions with 401 Invalid credentials', async (state) => {
      await expect(setup(state).accept('hash', 'pw')).resolves.toBe('INVALID');
      expect(await failure(setup(state).session(credential as never, issue))).toEqual({ status: 401, message: 'Invalid credentials' });
    });
    it('lets ACTIVE through to the invitation and session checks', async () => {
      await expect(setup('ACTIVE').accept('hash', 'pw')).resolves.toBe('USED_OR_REVOKED');
      expect(await failure(setup('ACTIVE').session(credential as never, issue))).toEqual({ status: 409, message: 'issued' });
    });
  });

  describe('CompaniesRepository (company profile, status page, admin activation)', () => {
    const platform = {} as PlatformRepository;
    const setup = (state: State, version = 0, extra: Rows = {}, updates: Rows = {}) =>
      new CompaniesRepository(fakeDb({ User: adminUser(), Company: company(state, version), ...extra }, updates).prisma, platform);
    const profile = { name: 'Company A', revision: 0 };
    it.each(['PENDING', 'REJECTED'] as const)('%s: status page allowed, active-only read 403, profile save 409', async (state) => {
      await expect(setup(state).self(admin(), false)).resolves.toMatchObject({ company: { status: state } });
      expect(await failure(setup(state).self(admin(), true))).toEqual({ status: 403, message: 'Company approval required' });
      expect(await failure(setup(state).save(admin(), profile, false))).toEqual({ status: 409, message: 'Company transition is not allowed' });
    });
    it('SUSPENDED: every company-user path is 401 Unauthorized', async () => {
      expect(await failure(setup('SUSPENDED').self(admin(), false))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(setup('SUSPENDED').self(admin(), true))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(setup('SUSPENDED').save(admin(), profile, false))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('ACTIVE: reads allowed and the profile save reaches its update', async () => {
      await expect(setup('ACTIVE').self(admin(), true)).resolves.toMatchObject({ company: { status: 'ACTIVE' } });
      expect(await failure(setup('ACTIVE', 0, {}, { Company: null }).save(admin(), profile, false))).toEqual({ status: 409, message: 'Company changed. Refresh before trying again' });
    });
    it('denies a stale company access version and a cross-tenant actor', async () => {
      expect(await failure(setup('ACTIVE', 1).self(admin(), true))).toEqual({ status: 401, message: 'Unauthorized' });
      expect(await failure(setup('ACTIVE').self(admin(OTHER_COMPANY), true))).toEqual({ status: 403, message: 'Company administrator permission required' });
    });
    const invitation = { id: 'inv', companyId: COMPANY_ID, userId: 'admin', acceptedAt: null, revokedAt: null, expiresAt: { epochMilliseconds: 0 } };
    it.each(DENIED)('denies primary admin activation for %s with 400 Invitation invalid, used or revoked', async (state) => {
      expect(await failure(setup(state, 0, { CompanyAdminInvitation: invitation }).accept('hash', 'Name', 'Password1'))).toEqual({ status: 400, message: 'Invitation invalid, used or revoked' });
    });
  });

  describe('OnboardingRepository.dismiss (OD-83 D3: company check inside the transaction)', () => {
    const inserted = (locks: string[]) => locks.some((ast) => ast.includes('onboarding_dismissals'));
    const setup = (state: State, version = 0) => {
      const db = fakeDb({ Company: company(state, version), User: adminUser() });
      return { db, repository: new OnboardingRepository(db.prisma) };
    };
    const denied = { status: 403, message: 'Company administrator access required' };
    it('denies a suspended company with 403 and inserts nothing', async () => {
      const { db, repository } = setup('SUSPENDED');
      expect(await failure(repository.dismiss(admin()))).toEqual(denied);
      expect(inserted(db.locks)).toBe(false);
    });
    it('denies a stale company access version with 403 and inserts nothing', async () => {
      const { db, repository } = setup('ACTIVE', 1);
      expect(await failure(repository.dismiss(admin()))).toEqual(denied);
      expect(inserted(db.locks)).toBe(false);
    });
    it('denies a cross-company actor with 403 and inserts nothing', async () => {
      const { db, repository } = setup('ACTIVE');
      expect(await failure(repository.dismiss(admin(OTHER_COMPANY)))).toEqual(denied);
      expect(inserted(db.locks)).toBe(false);
    });
    it('ACTIVE with the current version locks the company first and inserts the dismissal', async () => {
      const { db, repository } = setup('ACTIVE');
      await failure(repository.dismiss(admin()));
      expect(db.locks[0]).toContain('companies');
      expect(inserted(db.locks)).toBe(true);
    });
  });

  describe('AccessTokenStrategy.validate (request identity)', () => {
    const config = { get: (key: string) => (key === 'ACCESS_TOKEN_SECRET' ? 'a'.repeat(64) : key === 'REFRESH_TOKEN_SECRET' ? 'b'.repeat(64) : undefined) } as unknown as ConfigService;
    const setup = (state: State, role = 'COMPANY_ADMIN', version = 0) =>
      new AccessTokenStrategy(config, {
        findUserById: vi.fn().mockResolvedValue({ ...adminUser(), role, authVersion: 0 }),
        isCompanyActiveForUser: vi.fn().mockResolvedValue(state !== 'SUSPENDED'),
        hasDriverIdentity: vi.fn().mockResolvedValue(true),
        findCompanyAccess: vi.fn().mockResolvedValue(company(state, version)),
      } as unknown as AuthRepository);
    const payload = (role = 'COMPANY_ADMIN') => ({ ...admin(), role, typ: 'access', sessionVersion: 0 }) as TokenPayload;
    it.each(['PENDING', 'REJECTED'] as const)('%s company users reach the session with their status (OD-16); drivers get 401', async (state) => {
      await expect(setup(state).validate(payload())).resolves.toMatchObject({ companyStatus: state, companyVersion: 0 });
      expect(await failure(setup(state, 'DRIVER').validate(payload('DRIVER')))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('SUSPENDED is 401 for everyone', async () => {
      expect(await failure(setup('SUSPENDED').validate(payload()))).toEqual({ status: 401, message: 'Unauthorized' });
    });
    it('ACTIVE is allowed; a stale company access version is 401', async () => {
      await expect(setup('ACTIVE', 'DRIVER').validate(payload('DRIVER'))).resolves.toMatchObject({ companyStatus: 'ACTIVE' });
      expect(await failure(setup('ACTIVE', 'COMPANY_ADMIN', 1).validate(payload()))).toEqual({ status: 401, message: 'Unauthorized' });
    });
  });

  describe('AccessTokenGuard (company approval per endpoint)', () => {
    const run = async (companyStatus: string | undefined, allowStatus: boolean) => {
      const reflector = { getAllAndOverride: (key: string) => key === COMPANY_STATUS_ALLOWED && allowStatus } as unknown as Reflector;
      const guard = new AccessTokenGuard(reflector);
      vi.spyOn(Object.getPrototypeOf(AccessTokenGuard.prototype) as { canActivate: () => Promise<boolean> }, 'canActivate').mockResolvedValue(true);
      const request = { user: { ...admin(), companyStatus } };
      const context = { getHandler: () => run, getClass: () => AccessTokenGuard, switchToHttp: () => ({ getRequest: () => request }) };
      return failure(guard.canActivate(context as never));
    };
    it.each(['PENDING', 'REJECTED'] as const)('%s is 403 Company approval required unless the endpoint allows status', async (state) => {
      expect(await run(state, false)).toEqual({ status: 403, message: 'Company approval required' });
      expect(await run(state, true)).toEqual({ resolved: true });
    });
    it('ACTIVE and platform tokens pass', async () => {
      expect(await run('ACTIVE', false)).toEqual({ resolved: true });
      expect(await run(undefined, false)).toEqual({ resolved: true });
    });
  });

  describe('AuthRepository sign-in and refresh (only suspension blocks, OD-16)', () => {
    const setup = (state: State) => {
      const db = fakeDb({ Company: company(state), User: { ...adminUser(), role: 'COMPANY_ADMIN' } });
      return new AuthRepository(db.prisma);
    };
    it.each(['PENDING', 'REJECTED', 'ACTIVE'] as const)('%s company users may sign in and refresh', async (state) => {
      await expect(setup(state).isCompanyActiveForUser({ role: 'COMPANY_ADMIN', companyId: COMPANY_ID })).resolves.toBe(true);
      await expect(setup(state).withRefreshTokenLock('admin', async (_user, _save, active) => active)).resolves.toBe(true);
    });
    it.each(['PENDING', 'REJECTED', 'SUSPENDED'] as const)('a driver refresh uses driver.session: %s is denied (OD-86)', async (state) => {
      const repository = new AuthRepository(fakeDb({ Company: company(state), User: { id: 'driver', role: 'DRIVER', companyId: COMPANY_ID } }).prisma);
      await expect(repository.withRefreshTokenLock('driver', async (_user, _save, active) => active, 'driver.session')).resolves.toBe(false);
    });
    it('a driver refresh of an ACTIVE company is allowed (OD-86)', async () => {
      const repository = new AuthRepository(fakeDb({ Company: company('ACTIVE'), User: { id: 'driver', role: 'DRIVER', companyId: COMPANY_ID } }).prisma);
      await expect(repository.withRefreshTokenLock('driver', async (_user, _save, active) => active, 'driver.session')).resolves.toBe(true);
    });
    it('SUSPENDED company users may not', async () => {
      await expect(setup('SUSPENDED').isCompanyActiveForUser({ role: 'COMPANY_ADMIN', companyId: COMPANY_ID })).resolves.toBe(false);
      await expect(setup('SUSPENDED').withRefreshTokenLock('admin', async (_user, _save, active) => active)).resolves.toBe(false);
    });
  });
});
