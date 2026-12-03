import type { PrismaService } from '../prisma/prisma.service.js';
import { normalizeLocalityText } from '../localities/locality-search.js';

/**
 * OD-105 one-time readiness step: links a company's delivery zone to the listed town its
 * city text names, so parcels to that town resolve to the zone. A zone is linked ONLY when
 * its city exactly equals one town's Arabic or English name after the locality-search
 * normalization (no article stripping, prefixes or containment), the zone is active, no
 * other zone of the company names the same town, and the town is unlinked in that company.
 * Everything else is reported, never guessed. Only `delivery_zone_localities` rows are
 * inserted: no zone, plan, tariff or merchant pricing value changes. Re-running is a no-op.
 */
export const ZONE_TOWN_AUTOLINK_ACTOR = 'SYSTEM:zone-town-autolink';

export type ZoneTownSkipReason =
  | 'NO_MATCHING_TOWN'
  | 'AMBIGUOUS_TOWN'
  | 'TOWN_IN_ANOTHER_ZONE'
  | 'TOWN_CLAIMED_BY_SEVERAL_ZONES'
  | 'INACTIVE_ZONE';

type ZoneRow = { id: string; name: string; city: string; active: boolean };
type TownRow = { id: string; nameAr: string; nameEn: string };
type LinkRow = { zoneId: string; localityId: string };
export type ZoneTownUnmatched = { zoneId: string; name: string; city: string; reason: ZoneTownSkipReason };

export function planZoneTownLinks(
  zones: readonly ZoneRow[],
  towns: readonly TownRow[],
  existing: readonly LinkRow[],
): { links: LinkRow[]; unmatched: ZoneTownUnmatched[] } {
  const byName = new Map<string, Set<string>>();
  for (const town of towns)
    for (const name of [town.nameAr, town.nameEn]) {
      const key = normalizeLocalityText(name);
      if (!key) continue;
      byName.set(key, (byName.get(key) ?? new Set()).add(town.id));
    }
  const holder = new Map(existing.map((link) => [link.localityId, link.zoneId]));
  const unmatched: ZoneTownUnmatched[] = [];
  const skip = (zone: ZoneRow, reason: ZoneTownSkipReason) =>
    unmatched.push({ zoneId: zone.id, name: zone.name, city: zone.city, reason });
  const candidates: { zone: ZoneRow; localityId: string }[] = [];
  for (const zone of zones) {
    if (!zone.active) {
      skip(zone, 'INACTIVE_ZONE');
      continue;
    }
    const matches = byName.get(normalizeLocalityText(zone.city));
    if (!matches?.size) {
      skip(zone, 'NO_MATCHING_TOWN');
      continue;
    }
    if (matches.size > 1) {
      skip(zone, 'AMBIGUOUS_TOWN');
      continue;
    }
    const [localityId] = [...matches] as [string];
    const linkedTo = holder.get(localityId);
    if (linkedTo === zone.id) continue; // already linked: nothing to do, nothing to report
    if (linkedTo) {
      skip(zone, 'TOWN_IN_ANOTHER_ZONE');
      continue;
    }
    candidates.push({ zone, localityId });
  }
  const claims = new Map<string, number>();
  for (const { localityId } of candidates) claims.set(localityId, (claims.get(localityId) ?? 0) + 1);
  const links: LinkRow[] = [];
  for (const { zone, localityId } of candidates)
    if ((claims.get(localityId) ?? 0) > 1) skip(zone, 'TOWN_CLAIMED_BY_SEVERAL_ZONES');
    else links.push({ zoneId: zone.id, localityId });
  const order = new Map(zones.map((zone, index) => [zone.id, index]));
  unmatched.sort((a, b) => (order.get(a.zoneId) ?? 0) - (order.get(b.zoneId) ?? 0));
  return { links, unmatched };
}

export type ZoneTownAutoLinkResult = {
  companies: number;
  linked: { companyId: string; zoneId: string; zoneName: string; localityId: string }[];
  unmatched: (ZoneTownUnmatched & { companyId: string })[];
};

/**
 * Runs the plan per company under the same company row lock as zone-link writes, so a
 * concurrent manual link can never be duplicated or overridden.
 */
export async function linkZoneTowns(
  prisma: PrismaService,
  options: { companyIds?: readonly string[] } = {},
): Promise<ZoneTownAutoLinkResult> {
  const orm = prisma.db.orm.public;
  const towns = await orm.Locality.where({ active: true }).select('id', 'nameAr', 'nameEn').all();
  const companyIds = options.companyIds
    ? [...new Set(options.companyIds)]
    : [...new Set((await orm.DeliveryZone.select('companyId').all()).map((row) => row.companyId))];
  const result: ZoneTownAutoLinkResult = { companies: 0, linked: [], unmatched: [] };
  for (const companyId of [...companyIds].sort()) {
    await prisma.db.transaction(async (tx) => {
      await tx.execute(
        prisma.db.raw.sql`SELECT "id" FROM "companies" WHERE "id"=${companyId} FOR UPDATE`.affectedCount().build(),
      );
      const zones = await tx.orm.public.DeliveryZone.where({ companyId })
        .select('id', 'name', 'city', 'active')
        .orderBy((zone) => zone.id.asc())
        .all();
      if (!zones.length) return;
      const existing = await tx.orm.public.DeliveryZoneLocality.where({ companyId }).select('zoneId', 'localityId').all();
      const plan = planZoneTownLinks(zones, towns, existing);
      for (const link of plan.links)
        await tx.orm.public.DeliveryZoneLocality.create({
          companyId,
          zoneId: link.zoneId,
          localityId: link.localityId,
          createdById: ZONE_TOWN_AUTOLINK_ACTOR,
        });
      const names = new Map(zones.map((zone) => [zone.id, zone.name]));
      result.companies += 1;
      result.linked.push(...plan.links.map((link) => ({ companyId, zoneName: names.get(link.zoneId) ?? '', ...link })));
      result.unmatched.push(...plan.unmatched.map((row) => ({ companyId, ...row })));
    });
  }
  return result;
}
