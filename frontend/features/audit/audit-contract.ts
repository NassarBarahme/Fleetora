import { PLAN_LIMITS, type PlanLimit } from "@/features/plans/plan-contract";

/** BR-053 / OD-80: the platform audit log response (GET /platform/audit). Mirrors backend audit-entry.ts. */
export const AUDIT_TYPES = ["COMPANY_STATUS", "COMPANY_SETUP", "SUBSCRIPTION", "EXCEPTIONS", "PAYMENTS", "PLANS", "TEAM", "SETTINGS"] as const;
export type AuditType = (typeof AUDIT_TYPES)[number];
export const AUDIT_ACTIONS = [
  "COMPANY_APPROVED", "COMPANY_REJECTED", "COMPANY_SUSPENDED", "COMPANY_REACTIVATED", "COMPANY_CREATED", "COMPANY_ADMIN_INVITED", "COMPANY_ADMIN_INVITATION_REVOKED",
  "PLAN_ASSIGNED", "LIMIT_EXCEPTION_ADDED", "LIMIT_EXCEPTION_REMOVED", "PAYMENT_RECORDED", "PAYMENT_VOIDED",
  "PLAN_CREATED", "PLAN_VERSIONED", "PLAN_ARCHIVED",
  "PLATFORM_INVITATION_ISSUED", "PLATFORM_INVITATION_ACCEPTED", "PLATFORM_INVITATION_REVOKED", "PLATFORM_STAFF_CHANGED", "PLATFORM_BOOTSTRAP_ISSUED",
  "GRACE_DAYS_CHANGED",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
const STATUSES = ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"] as const;
export type CompanyStatusValue = (typeof STATUSES)[number];
export type PlanLabel = { nameAr: string; nameEn: string; version: number };
export type AuditDetails = {
  status?: { from: CompanyStatusValue | null; to: CompanyStatusValue };
  plan?: PlanLabel | null;
  previousPlan?: PlanLabel | null;
  period?: { from: string; to: string | null };
  /** value: null = unlimited; absent = not recorded. */
  limit?: { key: PlanLimit; value?: number | null };
  until?: string | null;
  payment?: { amount: string; currency: string; note: string | null };
  member?: { name: string | null; email: string | null };
  active?: boolean;
  /** OD-96: grace length change in whole days. */
  graceDays?: { from: number; to: number };
};
export type AuditRef = { id: string; name: string | null };
export type AuditEntry = {
  at: string;
  type: AuditType;
  action: AuditAction;
  actor: AuditRef | null;
  company: AuditRef | null;
  reason: string | null;
  details: AuditDetails;
};
export type AuditPage = { items: AuditEntry[]; page: number; pageSize: number; total: number; hasNext: boolean };
export type AuditActor = { id: string; name: string };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const text = (value: unknown) => typeof value === "string";
const nullable = (check: (value: unknown) => boolean) => (value: unknown) => value === null || check(value);
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));
const isStatus = (value: unknown) => STATUSES.some((status) => status === value);
const isPlan = (value: unknown) => record(value) && only(value, ["nameAr", "nameEn", "version"]) && text(value.nameAr) && text(value.nameEn) && Number.isInteger(value.version);
const isRef = (value: unknown) => record(value) && only(value, ["id", "name"]) && typeof value.id === "string" && uuid.test(value.id) && nullable(text)(value.name);

const DETAIL_CHECKS: Record<keyof AuditDetails, (value: unknown) => boolean> = {
  status: (value) => record(value) && only(value, ["from", "to"]) && nullable(isStatus)(value.from) && isStatus(value.to),
  plan: nullable(isPlan),
  previousPlan: nullable(isPlan),
  period: (value) => record(value) && only(value, ["from", "to"]) && day(value.from) && nullable(day)(value.to),
  limit: (value) => record(value) && only(value, ["key", "value"]) && PLAN_LIMITS.some((key) => key === value.key)
    && (value.value === undefined || value.value === null || Number.isInteger(value.value)),
  until: nullable(day),
  payment: (value) => record(value) && only(value, ["amount", "currency", "note"]) && text(value.amount) && text(value.currency) && nullable(text)(value.note),
  member: (value) => record(value) && only(value, ["name", "email"]) && nullable(text)(value.name) && nullable(text)(value.email),
  active: (value) => typeof value === "boolean",
  graceDays: (value) => record(value) && only(value, ["from", "to"]) && Number.isInteger(value.from) && Number.isInteger(value.to),
};
function isDetails(value: unknown): value is AuditDetails {
  return record(value) && Object.entries(value).every(([key, item]) => key in DETAIL_CHECKS && DETAIL_CHECKS[key as keyof AuditDetails](item));
}
/** Strict: unknown keys (raw details, internal ids) make the response invalid rather than rendered. */
export function isAuditEntry(value: unknown): value is AuditEntry {
  return record(value) && only(value, ["at", "type", "action", "actor", "company", "reason", "details"])
    && typeof value.at === "string" && !Number.isNaN(Date.parse(value.at))
    && AUDIT_TYPES.some((type) => type === value.type) && AUDIT_ACTIONS.some((action) => action === value.action)
    && nullable(isRef)(value.actor) && nullable(isRef)(value.company) && nullable(text)(value.reason) && isDetails(value.details);
}
export function isAuditPage(value: unknown): value is AuditPage {
  return record(value) && Array.isArray(value.items) && value.items.every(isAuditEntry)
    && [value.page, value.pageSize, value.total].every((n) => Number.isInteger(n) && Number(n) >= 0) && typeof value.hasNext === "boolean";
}
export function isAuditActors(value: unknown): value is { items: AuditActor[] } {
  return record(value) && Array.isArray(value.items)
    && value.items.every((item) => record(item) && typeof item.id === "string" && uuid.test(item.id) && typeof item.name === "string");
}

const QUERY_KEYS = ["action", "userId", "page", "pageSize", "actorId", "companyId", "type", "from", "to", "search"];
const calendarDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, date] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date;
};
/** The filters shared by the list and the export; null when any value is invalid. */
function filterParams(input: Record<string, unknown>): URLSearchParams | null {
  const params = new URLSearchParams();
  for (const key of ["actorId", "companyId"] as const) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || !uuid.test(value)) return null;
    params.set(key, value);
  }
  if (input.type !== undefined && input.type !== "") {
    if (!AUDIT_TYPES.some((type) => type === input.type)) return null;
    params.set("type", String(input.type));
  }
  for (const key of ["from", "to"] as const) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || !calendarDay(value)) return null;
    params.set(key, value);
  }
  const from = params.get("from"), to = params.get("to");
  if (from && to && from > to) return null;
  if (input.search !== undefined) {
    if (typeof input.search !== "string" || input.search.length > 100) return null;
    if (input.search.trim()) params.set("search", input.search.trim());
  }
  return params;
}
/** BFF validation of an audit read: returns the backend query string, or null when any field is invalid. */
export function auditQuery(input: Record<string, unknown>): string | null {
  if (Object.keys(input).some((key) => !QUERY_KEYS.includes(key))) return null;
  const page = input.page ?? 1, pageSize = input.pageSize ?? 25;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) return null;
  const filters = filterParams(input);
  if (!filters) return null;
  return new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...Object.fromEntries(filters) }).toString();
}
/** FR-PL-04: the export takes the list filters and no paging (the server caps the rows). */
export function auditExportQuery(input: Record<string, unknown>): string | null {
  if (Object.keys(input).some((key) => !QUERY_KEYS.includes(key) || key === "page" || key === "pageSize")) return null;
  return filterParams(input)?.toString() ?? null;
}
export type AuditExport = { filename: string; csv: string; rowCount: number; total: number; truncated: boolean };
const countOf = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
/** The export response: one CSV file and its counts, nothing else. */
export function isAuditExport(value: unknown): value is AuditExport {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).sort().join() === "csv,filename,rowCount,total,truncated" &&
    "filename" in value && typeof value.filename === "string" && /^[a-z0-9-]+\.csv$/.test(value.filename) &&
    "csv" in value && typeof value.csv === "string" &&
    "rowCount" in value && countOf(value.rowCount) && "total" in value && countOf(value.total) &&
    "truncated" in value && typeof value.truncated === "boolean";
}
