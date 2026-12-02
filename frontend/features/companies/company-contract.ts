import { record } from "@/features/platform/platform-contract";
export type Company = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  approvalStatus: "PENDING" | "ACTIVE" | "REJECTED";
  suspended: boolean;
  status: string;
  rejectionReason: string | null;
  currency: string;
  /** OD-56: the linked platform plan version (read-only); null only before a link exists. */
  platformPlan: CompanyPlatformPlan | null;
  revision: number;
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
};
export function isCompany(value: unknown): value is Company {
  return (
    record(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.phone === null || typeof value.phone === "string") &&
    (value.address === null || typeof value.address === "string") &&
    ["PENDING", "ACTIVE", "REJECTED"].includes(String(value.approvalStatus)) &&
    typeof value.suspended === "boolean" &&
    typeof value.status === "string" &&
    (value.rejectionReason === null ||
      typeof value.rejectionReason === "string") &&
    typeof value.currency === "string" &&
    (value.platformPlan === null || isCompanyPlatformPlan(value.platformPlan)) &&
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
    )
  );
}
