/**
 * OD-90: the backend refuses a creation above the company's plan limit with 409,
 * code PLAN_LIMIT_REACHED and details { limit, used, max }. Other 409 responses
 * keep their existing meaning, so callers check this first.
 */
export const PLAN_LIMIT_KEYS = ["maxDrivers", "maxStaffUsers", "maxMerchants", "maxParcelsPerMonth"] as const;
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];
export type PlanLimit = { limit: PlanLimitKey; used: number; max: number };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const limitKey = (value: unknown): value is PlanLimitKey => PLAN_LIMIT_KEYS.some((key) => key === value);

export function planLimitFrom(body: unknown): PlanLimit | null {
  const envelope = record(body);
  if (envelope?.code !== "PLAN_LIMIT_REACHED") return null;
  const details = record(envelope.details);
  if (!details || !limitKey(details.limit) || !count(details.used) || !count(details.max)) return null;
  return { limit: details.limit, used: details.used, max: details.max };
}
