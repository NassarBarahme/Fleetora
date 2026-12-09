import { Temporal } from 'temporal-polyfill';
import { businessDate, businessDayStart } from '../../common/business-time.js';
import type { LimitKey, Limits } from './subscription-policy.js';

/** OD-73: below 80% OK, from 80% NEAR, from 100% AT_LIMIT; null limit = UNLIMITED. */
export type UsageLevel = 'OK' | 'NEAR' | 'AT_LIMIT' | 'UNLIMITED';
export const NEAR_LIMIT_RATIO = 0.8;

export function usageLevel(used: number, limit: number | null): UsageLevel {
  if (limit === null) return 'UNLIMITED';
  if (used >= limit) return 'AT_LIMIT';
  return used >= limit * NEAR_LIMIT_RATIO ? 'NEAR' : 'OK';
}

/** OD-69..OD-72: aggregate counts only (BR-049). */
export type UsageCounts = { drivers: number; staffUsers: number; merchants: number; parcelsThisMonth: number };
export const USAGE_OF_LIMIT_ORDER: [keyof UsageCounts, LimitKey][] = [
  ['drivers', 'maxDrivers'],
  ['staffUsers', 'maxStaffUsers'],
  ['merchants', 'maxMerchants'],
  ['parcelsThisMonth', 'maxParcelsPerMonth'],
];

export function usageView(limits: Limits, counts: UsageCounts) {
  return USAGE_OF_LIMIT_ORDER.map(([key, limitKey]) => ({
    key,
    limitKey,
    used: counts[key],
    limit: limits[limitKey],
    level: usageLevel(counts[key], limits[limitKey]),
  }));
}

/** OD-72/OD-29: the current Asia/Hebron calendar month as [from, to) instants. */
export function hebronMonth(now: Temporal.Instant = Temporal.Now.instant()) {
  const first = Temporal.PlainDate.from(businessDate(now)).with({ day: 1 });
  const next = first.add({ months: 1 });
  return {
    month: first.toString().slice(0, 7),
    from: businessDayStart(first.toString()).toString(),
    to: businessDayStart(next.toString()).toString(),
  };
}
