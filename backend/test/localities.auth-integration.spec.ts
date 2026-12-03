import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import { PricingPageDto } from '../src/modules/merchant-pricing/merchant-pricing.dto.js';
import { LocalitiesRepository } from '../src/modules/localities/localities.repository.js';
import { LocalitiesService } from '../src/modules/localities/localities.service.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

const page = (search?: string) =>
  Object.assign(new PricingPageDto(), search === undefined ? {} : { search });

describe('OD-105 localities and zone links on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const fixtureCompanies: string[] = [];
  let prisma: PrismaService;
  let pricing: MerchantPricingService;
  let localities: LocalitiesService;
  let admin: TokenPayload;
  let foreign: TokenPayload;

  async function identity(
    role: 'COMPANY_ADMIN' | 'OPERATIONS' | 'ACCOUNTANT' = 'COMPANY_ADMIN',
    companyId?: string,
  ): Promise<TokenPayload> {
    let id = companyId;
    if (!id) {
      const company = await prisma.Company.create({
        name: 'Isolated locality fixture',
      });
      fixtureCompanies.push(company.id);
      id = company.id;
    }
    const user = await prisma.User.create({
      companyId: id,
      fullName: `Locality ${role} fixture`,
      password: randomUUID(),
      email: `${randomUUID()}@example.invalid`,
      role,
      isActive: true,
      isEmailVerified: true,
    });
    return { sub: user.id, orgId: id, email: user.email ?? '', role };
  }
  async function zone(who: TokenPayload, name: string) {
    return (
      await pricing.saveZone(who, {
        name,
        city: 'Fixture city',
        baseFee: '15',
        currency: 'ILS',
      })
    ).zone;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    pricing = new MerchantPricingService(
      new MerchantPricingRepository(new ParcelStore(prisma)),
    );
    localities = new LocalitiesService(new LocalitiesRepository(prisma));
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    admin = await identity();
    foreign = await identity();
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        for (const companyId of fixtureCompanies) {
          await prisma.db.orm.public.DeliveryZoneLocality.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.DeliveryZone.where({
            companyId,
          }).deleteAll();
          await prisma.User.where({ companyId }).deleteAll();
          await deleteCompanySubscriptionRows(prisma, { id: companyId });
          await prisma.Company.where({ id: companyId }).delete();
        }
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });

  it('searches the seeded list with Arabic variants, English and partial words', async () => {
    const first = async (search: string) =>
      (await localities.search({ search })).items[0]?.id;
    expect(await first('رام الله')).toBe('ramallah');
    expect(await first('اريحا')).toBe('jericho');
    expect(await first('خليل')).toBe('hebron');
    expect(await first('nablus')).toBe('nablus');
    expect(await first('khan')).toBe('khan-yunis');
    expect((await localities.search({ search: 'قلقيلية' })).items.map((item) => item.id)).toContain('qalqilya');
    expect((await localities.search({ search: 'zzzz' })).items).toEqual([]);
    const defaults = (await localities.search({})).items;
    expect(defaults.length).toBeGreaterThan(0);
    expect(defaults.length).toBeLessThanOrEqual(10);
    expect((await localities.search({ search: 'r' })).items.length).toBeLessThanOrEqual(20);
  });
  it('resolves a selected id outside the search and ignores an unknown one', async () => {
    const result = await localities.search({ search: 'nablus', selected: 'gaza' });
    expect(result.selected).toMatchObject({
      id: 'gaza',
      nameEn: 'Gaza City',
      nameAr: 'غزة',
      governorateEn: 'Gaza',
      region: 'gaza',
    });
    expect((await localities.search({ selected: 'not-a-place' })).selected).toBeNull();
  });
  it('finds the nearest town within 25 km and resolves stored labels', async () => {
    expect((await localities.nearest({ latitude: 31.904, longitude: 35.203 })).locality?.id).toBe('ramallah');
    expect((await localities.nearest({ latitude: 31.502, longitude: 34.467 })).locality?.id).toBe('gaza');
    expect((await localities.nearest({ latitude: 31.533, longitude: 35.099 })).locality?.id).toBe('hebron');
    expect(await localities.nearest({ latitude: 48.85, longitude: 2.35 })).toEqual({ locality: null, distanceKm: null });
    expect((await localities.match({ name: 'Ramallah' })).locality?.id).toBe('ramallah');
    expect((await localities.match({ name: 'رام الله' })).locality?.nameEn).toBe('Ramallah');
    expect((await localities.match({ name: 'Unlisted village' })).locality).toBeNull();
  });

  it('links and unlinks localities on a company zone and lists them with the zone', async () => {
    const north = await zone(admin, 'North');
    await expect(pricing.linkLocality(admin, north.id, 'ramallah')).resolves.toEqual({
      companyId: admin.orgId,
      zoneId: north.id,
      localities: [{ id: 'ramallah', nameAr: 'رام الله', nameEn: 'Ramallah' }],
    });
    // Repeating the same link is idempotent.
    expect((await pricing.linkLocality(admin, north.id, 'ramallah')).localities).toHaveLength(1);
    await pricing.linkLocality(admin, north.id, 'nablus');
    const listed = await pricing.zones(admin, page());
    expect(listed.items.find((item) => item.id === north.id)?.localities.map((item) => item.id)).toEqual(['nablus', 'ramallah']);
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId: admin.orgId, localityId: 'ramallah' }).first())
      .toMatchObject({ zoneId: north.id, createdById: admin.sub });
    expect((await pricing.unlinkLocality(admin, north.id, 'ramallah')).localities.map((item) => item.id)).toEqual(['nablus']);
    await expect(pricing.unlinkLocality(admin, north.id, 'ramallah')).rejects.toMatchObject({ status: 404 });
  });
  it('rejects a locality that already belongs to another zone of the same company', async () => {
    const north = await zone(admin, 'North');
    const south = await zone(admin, 'South');
    await pricing.linkLocality(admin, north.id, 'jenin');
    await expect(pricing.linkLocality(admin, south.id, 'jenin')).rejects.toMatchObject({ status: 409 });
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId: admin.orgId, localityId: 'jenin' }).all())
      .toEqual([expect.objectContaining({ zoneId: north.id })]);
  });
  it('lets different companies link the same locality to their own zones', async () => {
    const mine = await zone(admin, 'Mine');
    const theirs = await zone(foreign, 'Theirs');
    await pricing.linkLocality(admin, mine.id, 'bethlehem');
    await expect(pricing.linkLocality(foreign, theirs.id, 'bethlehem')).resolves.toMatchObject({ zoneId: theirs.id });
    const foreignList = await pricing.zones(foreign, page());
    expect(foreignList.items.find((item) => item.id === theirs.id)?.localities).toEqual([
      { id: 'bethlehem', nameAr: 'بيت لحم', nameEn: 'Bethlehem' },
    ]);
  });
  it('denies cross-company zones, unknown localities and non-admin roles', async () => {
    const theirs = await zone(foreign, 'Theirs');
    await pricing.linkLocality(foreign, theirs.id, 'tubas');
    await expect(pricing.linkLocality(admin, theirs.id, 'jericho')).rejects.toMatchObject({ status: 404 });
    await expect(pricing.unlinkLocality(admin, theirs.id, 'tubas')).rejects.toMatchObject({ status: 404 });
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ zoneId: theirs.id }).all()).toHaveLength(1);
    const mine = await zone(admin, 'Mine');
    await expect(pricing.linkLocality(admin, mine.id, 'not-a-place')).rejects.toMatchObject({ status: 404 });
    for (const role of ['OPERATIONS', 'ACCOUNTANT'] as const) {
      const staff = await identity(role, admin.orgId);
      await expect(Promise.resolve().then(() => pricing.linkLocality(staff, mine.id, 'jericho'))).rejects.toMatchObject({ status: 403 });
      await expect(Promise.resolve().then(() => pricing.unlinkLocality(staff, mine.id, 'jericho'))).rejects.toMatchObject({ status: 403 });
    }
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ zoneId: mine.id }).all()).toEqual([]);
  });
  it('serializes concurrent links of one locality to two zones: exactly one wins', async () => {
    const east = await zone(admin, 'East');
    const west = await zone(admin, 'West');
    const results = await Promise.allSettled([
      pricing.linkLocality(admin, east.id, 'salfit'),
      pricing.linkLocality(admin, west.id, 'salfit'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ status: 409 });
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId: admin.orgId, localityId: 'salfit' }).all()).toHaveLength(1);
  });
  it('enforces one zone per locality per company in the database itself', async () => {
    const east = await zone(admin, 'East');
    const west = await zone(admin, 'West');
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId: admin.orgId, zoneId: east.id, localityId: 'tulkarm', createdById: admin.sub });
    await expect(prisma.db.orm.public.DeliveryZoneLocality.create({ companyId: admin.orgId, zoneId: west.id, localityId: 'tulkarm', createdById: admin.sub })).rejects.toThrow();
    // The composite zone key rejects a link to another company's zone.
    const theirs = await zone(foreign, 'Theirs');
    await expect(prisma.db.orm.public.DeliveryZoneLocality.create({ companyId: admin.orgId, zoneId: theirs.id, localityId: 'jericho', createdById: admin.sub })).rejects.toThrow();
  });
});
