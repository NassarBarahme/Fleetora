import { record } from "@/features/platform/platform-contract";

/** OD-60: the current version of a platform plan, as returned by `/platform/plans`. */
export type PlatformPlan = {
  id: string;
  status: "ACTIVE" | "ARCHIVED";
  legacy: boolean;
  revision: number;
  versionId: string;
  version: number;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  maxDrivers: number | null;
  maxStaffUsers: number | null;
  maxMerchants: number | null;
  maxParcelsPerMonth: number | null;
  createdAt: string;
  updatedAt: string;
};
export const PLAN_LIMITS = ["maxDrivers", "maxStaffUsers", "maxMerchants", "maxParcelsPerMonth"] as const;
export type PlanLimit = (typeof PLAN_LIMITS)[number];
export const PLAN_LIMIT_MAX = 1_000_000_000;
export const PLAN_NAME_MAX = 120;
export const PLAN_DESCRIPTION_MAX = 500;
export const PLAN_FILTERS = ["ACTIVE", "ARCHIVED", "ALL"] as const;
export type PlanFilter = (typeof PLAN_FILTERS)[number];
/** The writable fields of a plan version; empty limits are `null` (unlimited). */
export type PlanFields = Pick<PlatformPlan, "nameAr" | "nameEn" | "descriptionAr" | "descriptionEn" | PlanLimit>;

const text = (value: unknown) => typeof value === "string";
const optionalText = (value: unknown) => value === null || typeof value === "string";
export const isPlanLimit = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= PLAN_LIMIT_MAX);

export function isPlatformPlan(value: unknown): value is PlatformPlan {
  return (
    record(value) &&
    text(value.id) &&
    (value.status === "ACTIVE" || value.status === "ARCHIVED") &&
    typeof value.legacy === "boolean" &&
    Number.isInteger(value.revision) &&
    text(value.versionId) &&
    Number.isInteger(value.version) &&
    text(value.nameAr) &&
    text(value.nameEn) &&
    optionalText(value.descriptionAr) &&
    optionalText(value.descriptionEn) &&
    PLAN_LIMITS.every((limit) => isPlanLimit(value[limit])) &&
    text(value.createdAt) &&
    text(value.updatedAt)
  );
}
export const isPlanList = (value: unknown): value is { items: PlatformPlan[] } =>
  record(value) && Array.isArray(value.items) && value.items.every(isPlatformPlan);
export const isPlanResult = (value: unknown): value is { plan: PlatformPlan } =>
  record(value) && isPlatformPlan(value.plan);

/** OD-95/OD-96: the platform grace length in whole days (0–90) with its revision (0 = never saved). */
export const GRACE_DAYS_MAX = 90;
export type GraceSetting = { graceDays: number; revision: number };
export const isGraceDays = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= GRACE_DAYS_MAX;
export function isGraceSetting(value: unknown): value is GraceSetting {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    "graceDays" in value && isGraceDays(value.graceDays) &&
    "revision" in value && typeof value.revision === "number" && Number.isInteger(value.revision) && value.revision >= 0;
}
