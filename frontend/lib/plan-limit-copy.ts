import type { PlanLimitKey } from "@/lib/api/plan-limit";

/** OD-90: what a company user reads when a creation reaches the plan limit (AR/EN). */
export const planLimitEnglish = {
  "Your company has reached its plan limit for drivers ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "Your company has reached its plan limit for drivers ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  "Your company has reached its plan limit for team members ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "Your company has reached its plan limit for team members ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  "Your company has reached its plan limit for merchants ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "Your company has reached its plan limit for merchants ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  "Your company has reached its plan limit for parcels this month ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "Your company has reached its plan limit for parcels this month ({used} of {max}). Contact the Fleetora platform team to change the plan.",
} as const;

type PlanLimitMessage = keyof typeof planLimitEnglish;

export const planLimitArabic: Record<PlanLimitMessage, string> = {
  "Your company has reached its plan limit for drivers ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "وصلت شركتك إلى حد الباقة لعدد السائقين ({used} من {max}). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
  "Your company has reached its plan limit for team members ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "وصلت شركتك إلى حد الباقة لعدد أعضاء الفريق ({used} من {max}). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
  "Your company has reached its plan limit for merchants ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "وصلت شركتك إلى حد الباقة لعدد التجار ({used} من {max}). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
  "Your company has reached its plan limit for parcels this month ({used} of {max}). Contact the Fleetora platform team to change the plan.":
    "وصلت شركتك إلى حد الباقة لعدد الطرود هذا الشهر ({used} من {max}). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
};

export const planLimitMessages: Record<PlanLimitKey, PlanLimitMessage> = {
  maxDrivers: "Your company has reached its plan limit for drivers ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  maxStaffUsers: "Your company has reached its plan limit for team members ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  maxMerchants: "Your company has reached its plan limit for merchants ({used} of {max}). Contact the Fleetora platform team to change the plan.",
  maxParcelsPerMonth: "Your company has reached its plan limit for parcels this month ({used} of {max}). Contact the Fleetora platform team to change the plan.",
};
