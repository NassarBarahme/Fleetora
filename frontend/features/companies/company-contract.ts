import { record } from "@/features/platform/platform-contract";
import { SUBSCRIPTION_PHASES, type SubscriptionPhase } from "@/lib/auth/session.types";
import { isInvitationState, type InvitationState } from "./admin-invitation";
export type Company = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  /** OD-212: optional contact details; absent on responses that do not carry them. */
  email?: string | null;
  website?: string | null;
  taxNumber?: string | null;
  /** OD-232/OD-234: the driver custody switch (company profile responses). */
  requireCustodyBeforeStart?: boolean;
  approvalStatus: "PENDING" | "ACTIVE" | "REJECTED";
  suspended: boolean;
  status: string;
  rejectionReason: string | null;
  currency: string;
  /** OD-56: the linked platform plan version (read-only); null only before a link exists. */
  platformPlan: CompanyPlatformPlan | null;
  revision: number;
  /** OD-95/OD-99: the subscription phase (platform list and details). */
  subscriptionPhase?: SubscriptionPhase;
  /** OD-62: last ACTIVE day of the current plan assignment (list items); null = no end date. */
  subscriptionEndsOn?: string | null;
  /** OD-75: headquarters city (OD-25 locality), list items only. */
  city?: string | null;
  createdAt?: string;
};
export type CompanyPlatformPlan = { nameAr: string; nameEn: string; version: number };
const isCompanyPlatformPlan = (value: unknown): value is CompanyPlatformPlan =>
  record(value) &&
  typeof value.nameAr === "string" &&
  typeof value.nameEn === "string" &&
  Number.isInteger(value.version);
export const companyPlanName = (plan: CompanyPlatformPlan | null, locale: string) =>
  plan ? (locale === "ar" ? plan.nameAr : plan.nameEn) : null;
export type CompanyDetails = {
  company: Company;
  primaryAdminId: string | null;
  admins: {
    id: string;
    name: string;
    email: string | null;
    active: boolean;
    verified: boolean;
  }[];
  events: {
    id: string;
    action: string;
    createdAt: string;
    details?: unknown;
  }[];
  /** OD-25: city and address only, no coordinates. */
  headquarters?: { locality: string | null; street: string | null; landmark: string | null } | null;
  /** OD-76: newest first. */
  statusHistory?: StatusHistoryEntry[];
  /** Latest administrator invitation: its state and, while pending, its expiry. Never a token. */
  adminInvitation?: { state: InvitationState; expiresAt: string | null };
};
export const COMPANY_STATUSES = ["PENDING", "ACTIVE", "SUSPENDED", "REJECTED"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];
export type StatusHistoryEntry = {
  id: string; action: string; from: CompanyStatus | null; to: CompanyStatus; reason: string | null; actorName: string | null; at: string;
};
export type CompanyPage = {
  items: Company[]; page: number; pageSize: number; hasNext: boolean; total: number;
  counts: Record<"ALL" | CompanyStatus, number>;
};
export type UsageItem = { key: "drivers" | "staffUsers" | "merchants" | "parcelsThisMonth"; used: number; limit: number | null; level: "OK" | "NEAR" | "AT_LIMIT" | "UNLIMITED" };
export type CompanyUsage = { companyId: string; month: { month: string; from: string; to: string }; items: UsageItem[] };
export function isCompany(value: unknown): value is Company {
  return (
    record(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.phone === null || typeof value.phone === "string") &&
    (value.address === null || typeof value.address === "string") &&
    [value.email, value.website, value.taxNumber].every((text) => text === undefined || text === null || typeof text === "string") &&
    (value.requireCustodyBeforeStart === undefined || typeof value.requireCustodyBeforeStart === "boolean") &&
    ["PENDING", "ACTIVE", "REJECTED"].includes(String(value.approvalStatus)) &&
    typeof value.suspended === "boolean" &&
    typeof value.status === "string" &&
    (value.rejectionReason === null ||
      typeof value.rejectionReason === "string") &&
    typeof value.currency === "string" &&
    (value.platformPlan === null || isCompanyPlatformPlan(value.platformPlan)) &&
    (value.subscriptionEndsOn === undefined || value.subscriptionEndsOn === null || (typeof value.subscriptionEndsOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.subscriptionEndsOn))) &&
    (value.subscriptionPhase === undefined || SUBSCRIPTION_PHASES.some((phase) => phase === value.subscriptionPhase)) &&
    Number.isInteger(value.revision)
  );
}
export function isCompanyDetails(value: unknown): value is CompanyDetails {
  return (
    record(value) &&
    isCompany(value.company) &&
    (value.primaryAdminId === null ||
      typeof value.primaryAdminId === "string") &&
    Array.isArray(value.admins) &&
    value.admins.every(
      (a) =>
        record(a) &&
        typeof a.id === "string" &&
        typeof a.name === "string" &&
        (a.email === null || typeof a.email === "string") &&
        typeof a.active === "boolean" &&
        typeof a.verified === "boolean",
    ) &&
    Array.isArray(value.events) &&
    value.events.every(
      (e) =>
        record(e) &&
        typeof e.id === "string" &&
        typeof e.action === "string" &&
        typeof e.createdAt === "string",
    ) &&
    (value.adminInvitation === undefined || (record(value.adminInvitation) && Object.keys(value.adminInvitation).sort().join() === "expiresAt,state" &&
      isInvitationState(value.adminInvitation.state) && (value.adminInvitation.expiresAt === null || typeof value.adminInvitation.expiresAt === "string"))) &&
    (value.statusHistory === undefined || (Array.isArray(value.statusHistory) && value.statusHistory.every(isHistoryEntry))) &&
    (value.headquarters === undefined || value.headquarters === null ||
      (record(value.headquarters) && optionalText(value.headquarters.locality) && optionalText(value.headquarters.street) && optionalText(value.headquarters.landmark)))
  );
}

const isStatus = (value: unknown): value is CompanyStatus => COMPANY_STATUSES.some((status) => status === value);
const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
const optionalText = (value: unknown) => value === null || typeof value === "string";
function isHistoryEntry(value: unknown): value is StatusHistoryEntry {
  return record(value) && typeof value.id === "string" && typeof value.action === "string" && (value.from === null || isStatus(value.from)) &&
    isStatus(value.to) && optionalText(value.reason) && optionalText(value.actorName) && typeof value.at === "string";
}
/** OD-75: one page plus the server total and status-tab counts. */
export function isCompanyPage(value: unknown): value is CompanyPage {
  return record(value) && Array.isArray(value.items) && value.items.every((item) => isCompany(item) && (!record(item) || item.city === undefined || optionalText(item.city))) &&
    typeof value.page === "number" && typeof value.hasNext === "boolean" && count(value.total) &&
    record(value.counts) && ["ALL", ...COMPANY_STATUSES].every((key) => record(value.counts) && count(value.counts[key]));
}
const USAGE_KEYS = ["drivers", "staffUsers", "merchants", "parcelsThisMonth"];
const LEVELS = ["OK", "NEAR", "AT_LIMIT", "UNLIMITED"];
/** OD-69..OD-73 / BR-049: aggregate counts only. */
export function isCompanyUsage(value: unknown): value is CompanyUsage {
  return record(value) && typeof value.companyId === "string" && record(value.month) && typeof value.month.month === "string" &&
    Array.isArray(value.items) && value.items.length === 4 && value.items.every((item) => record(item) && USAGE_KEYS.includes(String(item.key)) &&
      count(item.used) && (item.limit === null || count(item.limit)) && LEVELS.includes(String(item.level)));
}
