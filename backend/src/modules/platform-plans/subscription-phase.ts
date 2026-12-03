import { Temporal } from 'temporal-polyfill';
import { addBusinessDays, businessDate } from '../../common/business-time.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** OD-95: the subscription phase of a company, computed at request time. */
export const SUBSCRIPTION_PHASES = ['ACTIVE', 'GRACE', 'READ_ONLY'] as const;
export type SubscriptionPhase = (typeof SUBSCRIPTION_PHASES)[number];
/** OD-17/OD-96: platform-wide grace length in whole days. */
export const GRACE_DAYS_DEFAULT = 7;
export const GRACE_DAYS_MAX = 90;
/** OD-96: the id of the single platform settings row. */
export const PLATFORM_SETTINGS_ID = 'PLATFORM';

export type SubscriptionStatus = {
  phase: SubscriptionPhase;
  /** Last ACTIVE day (the current assignment's end date, OD-62); null = no end. */
  endsOn: string | null;
  /** Last GRACE day; equals endsOn when the grace length is 0. */
  graceEndsOn: string | null;
  /** First READ_ONLY day. */
  readOnlySince: string | null;
};

/**
 * OD-95: ACTIVE through the end date, GRACE for `graceDays` calendar days
 * after it, then READ_ONLY. All dates are Asia/Hebron calendar days (OD-29),
 * so plain YYYY-MM-DD comparison is exact. No end date is always ACTIVE.
 */
export function subscriptionStatus(endsOn: string | null, graceDays: number, today: string): SubscriptionStatus {
  if (endsOn === null) return { phase: 'ACTIVE', endsOn: null, graceEndsOn: null, readOnlySince: null };
  const graceEndsOn = addBusinessDays(endsOn, graceDays);
  const readOnlySince = addBusinessDays(graceEndsOn, 1);
  const phase: SubscriptionPhase = today <= endsOn ? 'ACTIVE' : today <= graceEndsOn ? 'GRACE' : 'READ_ONLY';
  return { phase, endsOn, graceEndsOn, readOnlySince };
}

/** `subscriptionStatus` at an instant, using its Asia/Hebron calendar day. */
export function subscriptionStatusAt(
  endsOn: string | null,
  graceDays: number,
  at: Temporal.Instant = Temporal.Now.instant(),
): SubscriptionStatus {
  return subscriptionStatus(endsOn, graceDays, businessDate(at));
}

/** `orm.public` of the client or of a transaction. */
export type SubscriptionOrm = PrismaService['db']['orm']['public'];

/** OD-96: the platform grace length; the default applies until SUPER_ADMIN saves one. */
export async function readGraceDays(orm: SubscriptionOrm): Promise<number> {
  const row = await orm.PlatformSetting.where({ id: PLATFORM_SETTINGS_ID }).select('graceDays').first();
  return row?.graceDays ?? GRACE_DAYS_DEFAULT;
}

/**
 * OD-62/OD-95: the phase of one company from its current (highest sequence)
 * assignment. A company with no assignment has no end date. Reads run one after
 * the other so they can share a transaction connection.
 */
export async function readSubscriptionStatus(
  orm: SubscriptionOrm,
  companyId: string,
  at: Temporal.Instant = Temporal.Now.instant(),
): Promise<SubscriptionStatus> {
  const current = await orm.CompanyPlanAssignment.where({ companyId })
    .orderBy((a) => a.sequence.desc())
    .select('endsOn')
    .first();
  return subscriptionStatusAt(current?.endsOn ?? null, await readGraceDays(orm), at);
}

/** OD-99: the phase of each listed company (platform list), with one grace read. */
export async function readSubscriptionStatuses(
  orm: SubscriptionOrm,
  companyIds: string[],
  at: Temporal.Instant = Temporal.Now.instant(),
): Promise<Map<string, SubscriptionStatus>> {
  if (!companyIds.length) return new Map();
  const rows = await orm.CompanyPlanAssignment.where((a) => a.companyId.in(companyIds))
    .select('companyId', 'sequence', 'endsOn')
    .all();
  const current = new Map<string, { sequence: number; endsOn: string | null }>();
  for (const row of rows) {
    const known = current.get(row.companyId);
    if (!known || row.sequence > known.sequence) current.set(row.companyId, row);
  }
  const graceDays = await readGraceDays(orm);
  return new Map(companyIds.map((id) => [id, subscriptionStatusAt(current.get(id)?.endsOn ?? null, graceDays, at)]));
}
