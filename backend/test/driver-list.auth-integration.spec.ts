import { FleetEvents } from '../src/modules/fleet/fleet-events.js';
import { randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { DriversRepository } from '../src/modules/drivers/drivers.repository.js';
import { DriversService } from '../src/modules/drivers/drivers.service.js';
import { VehiclesRepository } from '../src/modules/vehicles/vehicles.repository.js';
import {
  DRIVER_LIST_GROUPS,
  type DriverListGroup,
} from '../src/modules/drivers/drivers.types.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

// UI-00 / OD-44 driver list: account-state tabs, counts that equal the list,
// Arabic-normalized search, today's workload, and the admin-only live badge.
const companyId = '91111111-1111-4111-8111-111111111111';
const otherCompanyId = '92222222-2222-4222-8222-222222222222';
const adminId = '93333333-3333-4333-8333-333333333333';
const operationsId = '93333333-3333-4333-8333-333333333334';
const otherAdminId = '93333333-3333-4333-8333-333333333335';
const ahmad = '94444444-4444-4444-8444-444444444441';
const zaid = '94444444-4444-4444-8444-444444444442';
const mona = '94444444-4444-4444-8444-444444444443';
const foreign = '94444444-4444-4444-8444-444444444444';
const vehicleId = '95555555-5555-4555-8555-555555555551';
const foreignVehicleId = '95555555-5555-4555-8555-555555555552';
const admin: TokenPayload = { sub: adminId, orgId: companyId, role: 'COMPANY_ADMIN', email: 'list-admin@example.invalid' };
const operations: TokenPayload = { sub: operationsId, orgId: companyId, role: 'OPERATIONS', email: 'list-ops@example.invalid' };
const otherAdmin: TokenPayload = { sub: otherAdminId, orgId: otherCompanyId, role: 'COMPANY_ADMIN', email: 'list-other@example.invalid' };
const query = (extra: { search?: string; group?: DriverListGroup } = {}) => ({ page: 1, pageSize: 50, ...extra });

describe('driver list tabs, counts and workload against disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  let service: DriversService;

  async function cleanup() {
    guard.assertVerified();
    for (const id of [companyId, otherCompanyId]) {
      await prisma.Shipment.where({ companyId: id }).deleteAll();
      await prisma.db.orm.public.DriverAccount.where({ companyId: id }).deleteAll();
      await prisma.Worker.where({ companyId: id }).deleteAll();
      await prisma.Vehicle.where({ companyId: id }).deleteAll();
      await prisma.User.where({ companyId: id }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id });
      await prisma.Company.where({ id }).delete();
    }
  }
  async function user(id: string, company: string, role: 'COMPANY_ADMIN' | 'OPERATIONS' | 'DRIVER', isActive = true) {
    await prisma.User.create({
      id, companyId: company, role, fullName: `Fictional ${role}`,
      email: role === 'DRIVER' ? null : `${id}@example.invalid`,
      password: await bcrypt.hash(randomBytes(16).toString('hex'), 4),
      isActive, isEmailVerified: true,
    });
  }
  async function shipments(company: string, workerId: string, statuses: ('ASSIGNED' | 'OUT_FOR_DELIVERY' | 'DELIVERED')[], requestedBy: string) {
    for (const status of statuses)
      await prisma.Shipment.create({ companyId: company, requestedBy, workerId, destination: 'Fictional destination', status, custody: 'DRIVER' });
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    service = new DriversService(new DriversRepository(prisma), new VehiclesRepository(prisma), new FleetEvents());
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });

  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    await cleanup();
    for (const id of [companyId, otherCompanyId])
      await prisma.Company.create({ id, name: 'Fictional driver list test', plan: 'TRIAL', suspended: false });
    await user(adminId, companyId, 'COMPANY_ADMIN');
    await user(operationsId, companyId, 'OPERATIONS');
    await user(otherAdminId, otherCompanyId, 'COMPANY_ADMIN');
    await prisma.Vehicle.create({ id: vehicleId, companyId, type: 'VAN', plateNumber: 'LIST-101' });
    await prisma.Vehicle.create({ id: foreignVehicleId, companyId: otherCompanyId, type: 'CAR', plateNumber: 'LIST-FOREIGN' });
    // Active, with vehicle, activated app, online.
    await prisma.Worker.create({ id: ahmad, companyId, fullName: 'أحمد سالم', phone: '+970599100201', status: 'ACTIVE', vehicleId });
    // Suspended, no vehicle, never invited.
    await prisma.Worker.create({ id: zaid, companyId, fullName: 'Zaid Driver', phone: '+970 599 100 202', status: 'SUSPENDED' });
    // Active (offline), no vehicle, account exists but the login is deactivated.
    await prisma.Worker.create({ id: mona, companyId, fullName: 'Mona Driver', phone: '+970599100203', status: 'OFFLINE' });
    await prisma.Worker.create({ id: foreign, companyId: otherCompanyId, fullName: 'احمد Foreign', phone: '+970599100204', status: 'ACTIVE', vehicleId: foreignVehicleId });
    const ahmadUser = '96666666-6666-4666-8666-666666666661';
    const monaUser = '96666666-6666-4666-8666-666666666662';
    const foreignUser = '96666666-6666-4666-8666-666666666663';
    await user(ahmadUser, companyId, 'DRIVER');
    await user(monaUser, companyId, 'DRIVER', false);
    await user(foreignUser, otherCompanyId, 'DRIVER');
    await prisma.db.orm.public.DriverAccount.create({ companyId, workerId: ahmad, userId: ahmadUser, phone: '+970599100201' });
    await prisma.db.orm.public.DriverAccount.create({ companyId, workerId: mona, userId: monaUser, phone: '+970599100203' });
    await prisma.db.orm.public.DriverAccount.create({ companyId: otherCompanyId, workerId: foreign, userId: foreignUser, phone: '+970599100204' });
    await shipments(companyId, ahmad, ['ASSIGNED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED'], adminId);
    await shipments(companyId, mona, ['OUT_FOR_DELIVERY'], adminId);
    await shipments(otherCompanyId, foreign, ['ASSIGNED', 'ASSIGNED', 'ASSIGNED'], otherAdminId);
  });

  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        await cleanup();
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });

  const names = async (actor: TokenPayload, extra: Parameters<typeof query>[0] = {}) =>
    (await service.list(actor, query(extra))).items.map((item) => item.name);

  it('OD-44 groups drivers by account state with workload and app activation, own company only', async () => {
    const page = await service.list(admin, query());
    expect(page.companyId).toBe(companyId);
    expect(page.items).toEqual([
      expect.objectContaining({ id: mona, name: 'Mona Driver', status: 'OFFLINE', vehicle: null, appActivated: false, workload: { assigned: 0, outForDelivery: 1 }, presence: 'OFFLINE' }),
      expect.objectContaining({ id: zaid, status: 'SUSPENDED', vehicle: null, appActivated: false, workload: { assigned: 0, outForDelivery: 0 }, presence: null }),
      expect.objectContaining({ id: ahmad, name: 'أحمد سالم', appActivated: true, workload: { assigned: 2, outForDelivery: 1 }, presence: 'ONLINE', vehicle: expect.objectContaining({ id: vehicleId, plateNumber: 'LIST-101' }) }),
    ]);
    expect(JSON.stringify(page)).not.toMatch(/Foreign|LIST-FOREIGN/);
    expect(await names(admin, { group: 'ACTIVE' })).toEqual(['Mona Driver', 'أحمد سالم']);
    expect(await names(admin, { group: 'SUSPENDED' })).toEqual(['Zaid Driver']);
    expect(await names(admin, { group: 'NO_VEHICLE' })).toEqual(['Mona Driver', 'Zaid Driver']);
    expect(await names(admin, { group: 'APP_NOT_ACTIVATED' })).toEqual(['Mona Driver', 'Zaid Driver']);
  });

  it('UX-01 search folds Arabic letters and matches local phone forms, server-side and tenant-scoped', async () => {
    expect(await names(admin, { search: 'احمد' })).toEqual(['أحمد سالم']);
    expect(await names(admin, { search: '0599 100 202' })).toEqual(['Zaid Driver']);
    expect(await names(admin, { search: 'mona' })).toEqual(['Mona Driver']);
    expect(await names(admin, { search: '%' })).toEqual([]);
    expect(await names(otherAdmin, { search: 'احمد' })).toEqual(['احمد Foreign']);
  });

  it('UI-00 tab counts equal the filtered list for every group, with and without search', async () => {
    for (const search of [undefined, 'driver', 'احمد', '0599']) {
      const counts = await service.counts(admin, { search });
      expect(counts.companyId).toBe(companyId);
      expect(counts.total).toBe((await names(admin, { search })).length);
      for (const group of DRIVER_LIST_GROUPS)
        expect(counts.counts[group]).toBe((await names(admin, { search, group })).length);
    }
    expect(await service.counts(admin, {})).toEqual({ companyId, total: 3, counts: { ACTIVE: 2, SUSPENDED: 1, NO_VEHICLE: 2, APP_NOT_ACTIVATED: 2 } });
    expect(await service.counts(otherAdmin, {})).toEqual({ companyId: otherCompanyId, total: 1, counts: { ACTIVE: 1, SUSPENDED: 0, NO_VEHICLE: 0, APP_NOT_ACTIVATED: 0 } });
  });

  it('OD-44/OD-38 Operations reads the same list and counts without the live presence badge', async () => {
    const page = await service.list(operations, query());
    expect(page.items.map((item) => item.id)).toEqual([mona, zaid, ahmad]);
    for (const item of page.items) {
      expect(item).not.toHaveProperty('presence');
      expect(item).not.toHaveProperty('status');
    }
    expect(page.items.map((item) => item.accountState)).toEqual(['ACTIVE', 'SUSPENDED', 'ACTIVE']);
    const details = await service.details(operations, ahmad);
    expect(details.driver).toMatchObject({ id: ahmad, accountState: 'ACTIVE' });
    expect(details.driver).not.toHaveProperty('status');
    expect(JSON.stringify(page) + JSON.stringify(details)).not.toMatch(/ONLINE|OFFLINE|ON_BREAK/);
    expect((await service.details(admin, ahmad)).driver).toMatchObject({ status: 'ACTIVE', accountState: 'ACTIVE' });
    expect(page.items[2]).toMatchObject({ workload: { assigned: 2, outForDelivery: 1 }, appActivated: true });
    expect(await service.counts(operations, {})).toEqual(await service.counts(admin, {}));
  });

  it('denies roles without driver access to list and counts', async () => {
    for (const role of ['ACCOUNTANT', 'WAREHOUSE', 'MERCHANT', 'DRIVER'] as const) {
      const actor = { ...admin, role };
      await expect(service.list(actor, query())).rejects.toMatchObject({ status: 403 });
      await expect(service.counts(actor, {})).rejects.toMatchObject({ status: 403 });
    }
  });
});
