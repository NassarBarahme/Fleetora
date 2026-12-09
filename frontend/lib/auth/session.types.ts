export type SessionRole =
  | "PLATFORM_ADMIN"
  | "COMPANY_ADMIN"
  | "MERCHANT"
  | "ACCOUNTANT"
  | "OPERATIONS"
  | "WAREHOUSE";
export const sessionRoleLabels: Record<SessionRole, string> = {
  PLATFORM_ADMIN: "Platform administrator",
  COMPANY_ADMIN: "Company administrator",
  MERCHANT: "Merchant",
  ACCOUNTANT: "Accountant",
  OPERATIONS: "Operations",
  WAREHOUSE: "Warehouse staff",
};
/** OD-02 / BR-066: each company operates in exactly one of these currencies. */
export const COMPANY_CURRENCIES = ["ILS", "USD", "EUR", "JOD"] as const;
export type CompanyCurrency = (typeof COMPANY_CURRENCIES)[number];
/** OD-95/OD-98: the company subscription phase; dates for company users only (merchants get the phase, OD-91). */
export const SUBSCRIPTION_PHASES = ["ACTIVE", "GRACE", "READ_ONLY"] as const;
export type SubscriptionPhase = (typeof SUBSCRIPTION_PHASES)[number];
export type SessionSubscription = {
  phase: SubscriptionPhase;
  endsOn?: string | null;
  graceEndsOn?: string | null;
  readOnlySince?: string | null;
};
const SUBSCRIPTION_DATES = ["endsOn", "graceEndsOn", "readOnlySince"] as const;
export function isSessionSubscription(value: unknown): value is SessionSubscription {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const subscription = value as Record<string, unknown>;
  return SUBSCRIPTION_PHASES.some((phase) => phase === subscription.phase) &&
    SUBSCRIPTION_DATES.every((key) => {
      const date = subscription[key];
      return date === undefined || date === null || (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date));
    });
}
/** Only the known subscription fields reach the browser. */
export function publicSubscription(subscription: SessionSubscription): SessionSubscription {
  return {
    phase: subscription.phase,
    ...Object.fromEntries(SUBSCRIPTION_DATES.filter((key) => subscription[key] !== undefined).map((key) => [key, subscription[key]])),
  };
}
export type SessionCompany = {
  id: string;
  name: string;
  currency: CompanyCurrency;
  approvalStatus?: "PENDING" | "ACTIVE" | "REJECTED";
  subscription?: SessionSubscription;
  /** OD-216: the version of the company logo, null when there is none; only company staff receive it. */
  logoVersion?: number | null;
};
export type SessionUser = {
  id: string;
  name: string;
  email: string | null;
  role: SessionRole;
  orgId: string | null;
  company: SessionCompany | null;
};

const sessionRoles: readonly SessionRole[] = [
  "PLATFORM_ADMIN",
  "COMPANY_ADMIN",
  "MERCHANT",
  "ACCOUNTANT",
  "OPERATIONS",
  "WAREHOUSE",
];

export function isSessionUser(value: unknown): value is SessionUser {
  if (!value || typeof value !== "object") return false;

  const user = value as Record<string, unknown>;
  if (
    typeof user.id !== "string" ||
    user.id.length === 0 ||
    typeof user.name !== "string" ||
    (typeof user.email !== "string" && user.email !== null) ||
    typeof user.role !== "string" ||
    !sessionRoles.includes(user.role as SessionRole) ||
    (typeof user.orgId !== "string" && user.orgId !== null) ||
    !("company" in user)
  ) {
    return false;
  }

  if (user.role === "PLATFORM_ADMIN") {
    return user.orgId === null && user.company === null;
  }

  if (!user.company || typeof user.company !== "object") return false;
  const company = user.company as Record<string, unknown>;
  return (
    typeof company.id === "string" &&
    company.id.length > 0 &&
    typeof company.name === "string" &&
    typeof company.currency === "string" &&
    (COMPANY_CURRENCIES as readonly string[]).includes(company.currency) &&
    (company.approvalStatus === undefined || ["PENDING","ACTIVE","REJECTED"].includes(String(company.approvalStatus))) &&
    (company.subscription === undefined || isSessionSubscription(company.subscription)) &&
    (company.logoVersion === undefined || company.logoVersion === null || (typeof company.logoVersion === "number" && Number.isInteger(company.logoVersion) && company.logoVersion > 0)) &&
    company.id === user.orgId
  );
}
