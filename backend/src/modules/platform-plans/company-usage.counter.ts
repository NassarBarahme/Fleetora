import type { PrismaService } from '../prisma/prisma.service.js';
import { STAFF_ROLES } from '../staff/staff.types.js';
import { effectiveLimits, subscriptionToday, type LimitKey, type Limits } from './subscription-policy.js';
import { nearLimitKeys } from './company-attention.js';
import { hebronMonth, type UsageCounts } from './usage-policy.js';

type Db = PrismaService['db'];
type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
/** A transaction, or the runtime outside one: both run the same counting queries. */
type Queryable = Pick<Transaction, 'query'>;
type OrmScope = Pick<Transaction, 'orm'>;
type Month = ReturnType<typeof hebronMonth>;

export const UNLIMITED: Limits = { maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null };

/** OD-60/OD-69..OD-72: which usage count each plan limit is measured against. */
export const USAGE_OF_LIMIT: Record<LimitKey, keyof UsageCounts> = {
  maxDrivers: 'drivers',
  maxStaffUsers: 'staffUsers',
  maxMerchants: 'merchants',
  maxParcelsPerMonth: 'parcelsThisMonth',
};

/**
 * OD-66: the company's effective limits (current plan version raised by active exceptions).
 * A company with no linked version is unlimited, like Legacy (OD-17, OD-57).
 */
export async function readEffectiveLimits(scope: OrmScope, companyId: string, today = subscriptionToday()): Promise<Limits> {
  const orm = scope.orm.public;
  const company = await orm.Company.where({ id: companyId }).select('id', 'platformPlanVersionId').first();
  if (!company?.platformPlanVersionId) return UNLIMITED;
  const [version, exceptions] = await Promise.all([
    orm.PlatformPlanVersion.where({ id: company.platformPlanVersionId }).first(),
    orm.CompanyLimitException.where({ companyId }).where((e) => e.removedAt.isNull()).all(),
  ]);
  if (!version) return UNLIMITED;
  const plan: Limits = {
    maxDrivers: version.maxDrivers,
    maxStaffUsers: version.maxStaffUsers,
    maxMerchants: version.maxMerchants,
    maxParcelsPerMonth: version.maxParcelsPerMonth,
  };
  return effectiveLimits(plan, exceptions, today);
}

/**
 * OD-69..OD-72: the single definition of each usage count, shared by the platform usage
 * tab and plan-limit enforcement. Aggregate counts only, scoped by companyId (BR-049).
 */
export async function countUsageOf(
  db: Db,
  scope: Queryable,
  companyId: string,
  key: keyof UsageCounts,
  month: Month = hebronMonth(),
): Promise<number> {
  const raw = db.raw;
  const staffRoles = STAFF_ROLES.join(',');
  const query =
    key === 'drivers'
      ? // OD-69: non-offboarded drivers; suspended drivers keep their seat.
        raw.sql`SELECT count(*)::int AS total FROM workers w WHERE w."companyId"=${companyId} AND w."offboardedAt" IS NULL`
      : key === 'staffUsers'
        ? // OD-70: active users in staff roles, Company Admin included; pending invitations are not users.
          raw.sql`SELECT count(*)::int AS total FROM users u WHERE u."companyId"=${companyId} AND u."isActive" AND u.role::text = ANY(string_to_array(${staffRoles}, ','))`
        : key === 'merchants'
          ? // OD-71: every merchant, paused included.
            raw.sql`SELECT count(*)::int AS total FROM merchants m WHERE m."companyId"=${companyId}`
          : // OD-72: parcels created in the current Asia/Hebron month, cancelled included.
            raw.sql`SELECT count(*)::int AS total FROM shipments s WHERE s."companyId"=${companyId}
              AND s."createdAt">=${month.from}::timestamptz AND s."createdAt"<${month.to}::timestamptz`;
  const rows = await scope.query(query.returnsRow({ total: 'pg/int4@1' }).build());
  return rows[0]?.total ?? 0;
}

export async function countUsage(db: Db, scope: Queryable, companyId: string, month: Month = hebronMonth()): Promise<UsageCounts> {
  const [drivers, staffUsers, merchants, parcelsThisMonth] = await Promise.all(
    (['drivers', 'staffUsers', 'merchants', 'parcelsThisMonth'] as const).map((key) => countUsageOf(db, scope, companyId, key, month)),
  );
  return { drivers, staffUsers, merchants, parcelsThisMonth };
}

/**
 * The same four usage definitions as `countUsageOf`, grouped for many companies at once (platform inbox and
 * list filters, BR-049: aggregate counts only). Keep the predicates identical to `countUsageOf`.
 */
export async function countUsageForCompanies(
  db: Db,
  scope: Queryable,
  companyIds: string[],
  month: Month = hebronMonth(),
): Promise<Map<string, UsageCounts>> {
  const result = new Map<string, UsageCounts>(companyIds.map((id) => [id, { drivers: 0, staffUsers: 0, merchants: 0, parcelsThisMonth: 0 }]));
  if (!companyIds.length) return result;
  const raw = db.raw;
  const ids = companyIds.join(',');
  const staffRoles = STAFF_ROLES.join(',');
  const row = { companyId: 'pg/text@1', total: 'pg/int4@1' } as const;
  const [drivers, staffUsers, merchants, parcels] = await Promise.all([
    scope.query(raw.sql`SELECT w."companyId" AS "companyId", count(*)::int AS total FROM workers w WHERE w."companyId" = ANY(string_to_array(${ids}, ',')) AND w."offboardedAt" IS NULL GROUP BY w."companyId"`.returnsRow(row).build()),
    scope.query(raw.sql`SELECT u."companyId" AS "companyId", count(*)::int AS total FROM users u WHERE u."companyId" = ANY(string_to_array(${ids}, ',')) AND u."isActive" AND u.role::text = ANY(string_to_array(${staffRoles}, ',')) GROUP BY u."companyId"`.returnsRow(row).build()),
    scope.query(raw.sql`SELECT m."companyId" AS "companyId", count(*)::int AS total FROM merchants m WHERE m."companyId" = ANY(string_to_array(${ids}, ',')) GROUP BY m."companyId"`.returnsRow(row).build()),
    scope.query(raw.sql`SELECT s."companyId" AS "companyId", count(*)::int AS total FROM shipments s WHERE s."companyId" = ANY(string_to_array(${ids}, ','))
      AND s."createdAt">=${month.from}::timestamptz AND s."createdAt"<${month.to}::timestamptz GROUP BY s."companyId"`.returnsRow(row).build()),
  ]);
  for (const [key, rows] of [['drivers', drivers], ['staffUsers', staffUsers], ['merchants', merchants], ['parcelsThisMonth', parcels]] as const)
    for (const entry of rows) {
      const counts = result.get(entry.companyId);
      if (counts) counts[key] = entry.total;
    }
  return result;
}

/**
 * Companies at >= 90% of any effective limit (shared by the inbox and the company-list filter), with which
 * counts qualify. Effective limits are the plan version raised by open exceptions (OD-66), exactly as the
 * usage tab computes them; companies with only unlimited limits are skipped without counting.
 */
export async function readNearLimitCompanies(
  db: Db,
  companyIds: string[],
  today = subscriptionToday(),
  month: Month = hebronMonth(),
): Promise<Map<string, (keyof UsageCounts)[]>> {
  const near = new Map<string, (keyof UsageCounts)[]>();
  if (!companyIds.length) return near;
  const orm = db.orm.public;
  const scope = db.runtime();
  const companies = await orm.Company.where((c) => c.id.in(companyIds)).select('id', 'platformPlanVersionId').all();
  const versionIds = [...new Set(companies.flatMap((c) => (c.platformPlanVersionId ? [c.platformPlanVersionId] : [])))];
  const versions = versionIds.length ? await orm.PlatformPlanVersion.where((v) => v.id.in(versionIds)).all() : [];
  const byVersion = new Map(versions.map((v) => [v.id, v]));
  const limited = companies.filter((c) => {
    const v = c.platformPlanVersionId ? byVersion.get(c.platformPlanVersionId) : undefined;
    return v && [v.maxDrivers, v.maxStaffUsers, v.maxMerchants, v.maxParcelsPerMonth].some((value) => value !== null);
  });
  if (!limited.length) return near;
  const limitedIds = limited.map((c) => c.id);
  const [exceptions, counts] = await Promise.all([
    orm.CompanyLimitException.where((e) => e.companyId.in(limitedIds)).where((e) => e.removedAt.isNull()).all(),
    countUsageForCompanies(db, scope, limitedIds, month),
  ]);
  for (const company of limited) {
    const version = byVersion.get(company.platformPlanVersionId ?? '');
    const usage = counts.get(company.id);
    if (!version || !usage) continue;
    const limits = effectiveLimits(
      { maxDrivers: version.maxDrivers, maxStaffUsers: version.maxStaffUsers, maxMerchants: version.maxMerchants, maxParcelsPerMonth: version.maxParcelsPerMonth },
      exceptions.filter((e) => e.companyId === company.id),
      today,
    );
    const keys = nearLimitKeys(limits, usage);
    if (keys.length) near.set(company.id, keys);
  }
  return near;
}
