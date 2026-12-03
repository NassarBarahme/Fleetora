import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import {
  ZONE_TOWN_AUTOLINK_ACTOR,
  linkZoneTowns,
} from '../src/modules/merchant-pricing/zone-town-autolink.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';

const companyId = '91111111-1111-4111-8111-111111111111';
const otherCompanyId = '92222222-2222-4222-8222-222222222222';
const adminId = '93333333-3333-4333-8333-333333333331';

describe('OD-105 one-time zone ↔ town auto-link on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;

  async function cleanup() {
    guard.assertVerified();
    const orm = prisma.db.orm.public;
    for (const id of [companyId, otherCompanyId]) {
      await deletePricingVersionRows(prisma, id);
      await orm.PlanZoneTariff.where({ companyId: id }).deleteAll();
      await orm.MerchantPlan.where({ companyId: id }).deleteAll();
      await orm.DeliveryZone.where({ companyId: id }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id });
      await prisma.Company.where({ id }).delete();
    }
  }
  const zone = (company: string, name: string, city: string, active = true) =>
    prisma.db.orm.public.DeliveryZone.create({ companyId: company, name, city, baseFeeMinor: 1500n, currency: 'ILS', active });
  const ours = (result: Awaited<ReturnType<typeof linkZoneTowns>>) => ({
    linked: result.linked.filter((row) => row.companyId === companyId),
    unmatched: result.unmatched.filter((row) => row.companyId === companyId),
  });
  const money = async () =>
    (await prisma.db.orm.public.DeliveryZone.where({ companyId }).all())
      .map((row) => `${row.id}:${row.baseFeeMinor}:${row.revision}:${String(row.active)}`)
      .sort();

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    await cleanup();
    for (const id of [companyId, otherCompanyId])
      await prisma.Company.create({ id, name: 'Fictional auto-link test', plan: 'TRIAL', suspended: false });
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

  it('links exact (Arabic-normalized) city matches only, reports the rest, and is idempotent', async () => {
    const nablus = await zone(companyId, 'North', 'نابـلس');
    const ramallah = await zone(companyId, 'Centre', 'رام الله');
    const partial = await zone(companyId, 'Old city', 'نابلس - البلدة القديمة');
    const inactive = await zone(companyId, 'Closed', 'جنين', false);
    const taken = await zone(companyId, 'South', 'الخليل');
    const holder = await zone(companyId, 'Hebron holder', 'Fixture');
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId, zoneId: holder.id, localityId: 'hebron', createdById: adminId });
    // Another company's link to the same town never blocks this company (and vice versa).
    const foreign = await zone(otherCompanyId, 'Foreign', 'رام الله');
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId: otherCompanyId, zoneId: foreign.id, localityId: 'nablus', createdById: adminId });
    const before = await money();

    const first = ours(await linkZoneTowns(prisma, { companyIds: [companyId, otherCompanyId] }));
    expect(first.linked.map((row) => [row.zoneId, row.localityId]).sort()).toEqual(
      [[nablus.id, 'nablus'], [ramallah.id, 'ramallah']].sort(),
    );
    expect(first.unmatched.map((row) => [row.zoneId, row.reason]).sort()).toEqual(
      [
        [partial.id, 'NO_MATCHING_TOWN'],
        [inactive.id, 'INACTIVE_ZONE'],
        [taken.id, 'TOWN_IN_ANOTHER_ZONE'],
        [holder.id, 'NO_MATCHING_TOWN'],
      ].sort(),
    );
    const links = await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId }).all();
    expect(links.map((row) => `${row.zoneId}:${row.localityId}`).sort()).toEqual(
      [`${nablus.id}:nablus`, `${ramallah.id}:ramallah`, `${holder.id}:hebron`].sort(),
    );
    expect(links.filter((row) => row.zoneId !== holder.id).every((row) => row.createdById === ZONE_TOWN_AUTOLINK_ACTOR)).toBe(true);
    // The other company's zone is linked to its own Ramallah; its Nablus link is untouched.
    expect(
      (await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId: otherCompanyId }).all())
        .map((row) => row.localityId)
        .sort(),
    ).toEqual(['nablus', 'ramallah']);

    // No money change: zones, plan versions and merchant versions are untouched.
    expect(await money()).toEqual(before);
    expect(await prisma.db.orm.public.PricingPlanVersion.where({ companyId }).all()).toEqual([]);
    expect(await prisma.db.orm.public.MerchantPricingVersion.where({ companyId }).all()).toEqual([]);

    const second = ours(await linkZoneTowns(prisma, { companyIds: [companyId, otherCompanyId] }));
    expect(second.linked).toEqual([]);
    expect(second.unmatched.map((row) => [row.zoneId, row.reason]).sort()).toEqual(
      first.unmatched.map((row) => [row.zoneId, row.reason]).sort(),
    );
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId }).all()).toHaveLength(3);
  });

  it('links no zone when several zones of one company name the same town', async () => {
    const a = await zone(companyId, 'A', 'قلقيلية');
    const b = await zone(companyId, 'B', 'Qalqilya');
    const result = ours(await linkZoneTowns(prisma, { companyIds: [companyId, otherCompanyId] }));
    expect(result.linked).toEqual([]);
    expect(result.unmatched.map((row) => [row.zoneId, row.reason]).sort()).toEqual(
      [[a.id, 'TOWN_CLAIMED_BY_SEVERAL_ZONES'], [b.id, 'TOWN_CLAIMED_BY_SEVERAL_ZONES']].sort(),
    );
    expect(await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId }).all()).toEqual([]);
  });

  it('never links a zone to a town claimed concurrently through the company lock', async () => {
    const z = await zone(companyId, 'Race', 'سلفيت');
    const other = await zone(companyId, 'Racer', 'Fixture');
    const [result] = await Promise.all([
      linkZoneTowns(prisma, { companyIds: [companyId, otherCompanyId] }),
      prisma.db.transaction(async (tx) => {
        await tx.execute(
          prisma.db.raw.sql`SELECT "id" FROM "companies" WHERE "id"=${companyId} FOR UPDATE`.affectedCount().build(),
        );
        if (!(await tx.orm.public.DeliveryZoneLocality.where({ companyId, localityId: 'salfit' }).first()))
          await tx.orm.public.DeliveryZoneLocality.create({ companyId, zoneId: other.id, localityId: 'salfit', createdById: randomUUID() });
      }),
    ]);
    const links = await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId, localityId: 'salfit' }).all();
    expect(links).toHaveLength(1);
    const mine = ours(result);
    if (links[0]!.zoneId === z.id) expect(mine.linked.map((row) => row.zoneId)).toEqual([z.id]);
    else expect(mine.unmatched.find((row) => row.zoneId === z.id)?.reason).toBe('TOWN_IN_ANOTHER_ZONE');
  });
});
