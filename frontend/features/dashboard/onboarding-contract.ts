/**
 * OD-47: the "Get started" checklist contract. Steps are derived on the server
 * (`deriveOnboarding`); the web app validates and renders them, adding only each
 * step's destination page.
 */
export const onboardingSteps = ["HEADQUARTERS", "PRICED_ZONE", "DRIVER_APP", "MERCHANT", "FIRST_PARCEL"] as const;
export type OnboardingStep = (typeof onboardingSteps)[number];

/** The exact page where each incomplete step is done. */
export const onboardingLinks: Record<OnboardingStep, string> = {
  HEADQUARTERS: "/app/settings#headquarters",
  PRICED_ZONE: "/app/pricing",
  DRIVER_APP: "/app/drivers?group=APP_NOT_ACTIVATED",
  MERCHANT: "/app/merchants/new",
  FIRST_PARCEL: "/app/parcels/new",
};

export type OnboardingStatus = {
  steps: { step: OnboardingStep; done: boolean; progress?: { activated: number; invited: number } }[];
  completed: number;
  total: number;
  dismissed: boolean;
  visible: boolean;
};
export type OnboardingScope = { userId: string; companyId: string };
export type OnboardingOperation = "status" | "dismiss";
export type OnboardingFailure = "unavailable" | "forbidden" | "changed" | "unauthenticated";
export type OnboardingResult = { status: "ready"; data: OnboardingStatus } | { status: OnboardingFailure };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

export function parseOnboarding(value: unknown): OnboardingStatus | null {
  if (!record(value) || !Array.isArray(value.steps) || value.steps.length !== onboardingSteps.length) return null;
  const steps: OnboardingStatus["steps"] = [];
  for (const [index, item] of value.steps.entries()) {
    const step = onboardingSteps[index];
    if (!record(item) || item.step !== step || typeof item.done !== "boolean") return null;
    if (step === "MERCHANT") {
      const progress = item.progress;
      if (!record(progress) || !count(progress.activated) || !count(progress.invited) || progress.activated > progress.invited)
        return null;
      steps.push({ step, done: item.done, progress: { activated: progress.activated, invited: progress.invited } });
    } else steps.push({ step, done: item.done });
  }
  const completed = steps.filter((step) => step.done).length;
  if (value.completed !== completed || value.total !== onboardingSteps.length) return null;
  if (typeof value.dismissed !== "boolean" || typeof value.visible !== "boolean") return null;
  // Auto-hide at 5/5 and after dismissal are server rules; a contradicting reply is invalid.
  if (value.visible !== (!value.dismissed && completed < onboardingSteps.length)) return null;
  return { steps, completed, total: onboardingSteps.length, dismissed: value.dismissed, visible: value.visible };
}
