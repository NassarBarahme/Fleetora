import type { PrismaService } from '../prisma/prisma.service.js';
import { STAFF_ROLES } from '../staff/staff.types.js';
import { effectiveLimits, subscriptionToday, type LimitKey, type Limits } from './subscription-policy.js';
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
