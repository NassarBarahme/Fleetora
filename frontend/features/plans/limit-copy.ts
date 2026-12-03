import type { PlanLimit } from "./plan-contract";

/** One set of plan-limit labels for the subscription tab and the platform audit log. */
export const LIMIT_LABELS: Record<PlanLimit, [string, string]> = {
  maxDrivers: ["Drivers", "السائقون"],
  maxStaffUsers: ["Staff users", "مستخدمو الفريق"],
  maxMerchants: ["Merchants", "التجار"],
  maxParcelsPerMonth: ["Parcels per month", "الطرود شهريًا"],
};
