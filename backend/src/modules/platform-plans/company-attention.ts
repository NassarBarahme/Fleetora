import { addBusinessDays } from '../../common/business-time.js';
import type { SubscriptionPhase } from './subscription-phase.js';
import type { Limits } from './subscription-policy.js';
import { USAGE_OF_LIMIT_ORDER, type UsageCounts } from './usage-policy.js';

/**
 * The one definition of "needs attention" and of the platform company-list subscription filters.
 * Phase and expiry are expressed as bounds on the end date of the current plan assignment (OD-62),
 * derived from the same OD-95 rule as `subscriptionStatus`, so a SQL filter and the phase shown in a
 * row cannot disagree. Aggregate counts only (BR-049).
 */
export const ATTENTION_EXPIRY_DAYS = 14;
export const EXPIRY_WINDOWS = [7, 30, 60] as const;
export type ExpiryWindow = (typeof EXPIRY_WINDOWS)[number];
/** Near plan limit: used >= 90% of an effective limit. */
export const NEAR_LIMIT_PERCENT = 90;

/** Inclusive bounds on the current assignment's end date; `includeNone` covers "no end date". */
export type EndsOnBounds = { min?: string; max?: string; includeNone: boolean };

export function matchesBounds(endsOn: string | null, bounds: EndsOnBounds): boolean {
  if (endsOn === null) return bounds.includeNone;
  return (bounds.min === undefined || endsOn >= bounds.min) && (bounds.max === undefined || endsOn <= bounds.max);
}

/** OD-95: ACTIVE through the end date (or no end), GRACE for `graceDays` after it, then READ_ONLY. */
export function phaseBounds(phase: SubscriptionPhase, graceDays: number, today: string): EndsOnBounds {
  const lastGraceStart = addBusinessDays(today, -graceDays); // earliest end date still inside GRACE today
  if (phase === 'ACTIVE') return { min: today, includeNone: true };
  if (phase === 'GRACE') return { min: lastGraceStart, max: addBusinessDays(today, -1), includeNone: false };
  return { max: addBusinessDays(lastGraceStart, -1), includeNone: false };
}

/** Still ACTIVE and ending within `days` days, today included. */
export function expiryBounds(days: number, today: string): EndsOnBounds {
  return { min: today, max: addBusinessDays(today, days), includeNone: false };
}

function intersect(a: EndsOnBounds, b: EndsOnBounds): EndsOnBounds {
  const mins = [a.min, b.min].filter((value): value is string => value !== undefined);
  const maxes = [a.max, b.max].filter((value): value is string => value !== undefined);
  return {
    ...(mins.length ? { min: mins.reduce((x, y) => (x > y ? x : y)) } : {}),
    ...(maxes.length ? { max: maxes.reduce((x, y) => (x < y ? x : y)) } : {}),
    includeNone: a.includeNone && b.includeNone,
  };
}

export type SubscriptionFilter = { phase?: SubscriptionPhase; expiresWithinDays?: number };

/** The end dates matching every given subscription filter. */
export function endsOnBounds(filter: SubscriptionFilter, graceDays: number, today: string): EndsOnBounds {
  let bounds: EndsOnBounds = { includeNone: true };
  if (filter.phase) bounds = intersect(bounds, phaseBounds(filter.phase, graceDays, today));
  if (filter.expiresWithinDays !== undefined) bounds = intersect(bounds, expiryBounds(filter.expiresWithinDays, today));
  return bounds;
}

/** True when the bounds cannot match any date (for example GRACE and expiring in the future). */
export function boundsEmpty(bounds: EndsOnBounds): boolean {
  return !bounds.includeNone && bounds.min !== undefined && bounds.max !== undefined && bounds.min > bounds.max;
}

/** Usage counts that are at or above 90% of their effective limit; unlimited limits never qualify. */
export function nearLimitKeys(limits: Limits, counts: UsageCounts): (keyof UsageCounts)[] {
  return USAGE_OF_LIMIT_ORDER.filter(([key, limitKey]) => {
    const limit = limits[limitKey];
    return limit !== null && counts[key] * 100 >= limit * NEAR_LIMIT_PERCENT;
  }).map(([key]) => key);
}
