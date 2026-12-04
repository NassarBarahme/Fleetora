import { planLimitFrom, type PlanLimit } from "@/lib/api/plan-limit";
import {
  subscriptionReadOnlyFrom,
  type SubscriptionReadOnly,
} from "@/lib/api/subscription-read-only";

/**
 * OD-90/OD-98: one company-wide refusal shared by every company-app write.
 * The backend answers a refused write with 409 and one of these codes; any
 * other 409 keeps its feature-specific conflict meaning.
 */
export type CompanyRefusal =
  | { code: "SUBSCRIPTION_READ_ONLY"; readOnly: SubscriptionReadOnly }
  | { code: "PLAN_LIMIT_REACHED"; limit: PlanLimit };

/** Reads a 409 body; returns null unless it is one of the two company-wide codes. */
export function companyRefusalFrom(body: unknown): CompanyRefusal | null {
  const readOnly = subscriptionReadOnlyFrom(body);
  if (readOnly) return { code: "SUBSCRIPTION_READ_ONLY", readOnly };
  const limit = planLimitFrom(body);
  return limit ? { code: "PLAN_LIMIT_REACHED", limit } : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

/**
 * Reads a refusal already shaped by this app's server (the /api/company reply).
 * It is validated exactly like the backend envelope it was built from.
 */
export function companyRefusalOf(value: unknown): CompanyRefusal | null {
  const source = record(value);
  if (!source) return null;
  const readOnly = subscriptionReadOnlyFrom({
    code: source.code,
    details: source.readOnly,
  });
  if (source.code === "SUBSCRIPTION_READ_ONLY" && readOnly)
    return { code: "SUBSCRIPTION_READ_ONLY", readOnly };
  const limit = planLimitFrom({ code: source.code, details: source.limit });
  return limit ? { code: "PLAN_LIMIT_REACHED", limit } : null;
}
