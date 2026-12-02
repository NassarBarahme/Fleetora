/**
 * OD-51: the public merchant activation page. One definition of the steps and of the
 * generic preview outcomes, shared by the route handler, the page and its tests.
 */
export const merchantActivationChecks = ["valid", "unusable", "limited", "unavailable"] as const;
export type MerchantActivationCheck = (typeof merchantActivationChecks)[number];

export function isMerchantActivationCheck(value: unknown): value is MerchantActivationCheck {
  return merchantActivationChecks.some((check) => check === value);
}

/** Open the link (web) → open the app → review and accept in the app (OD-13 agreement). */
export const merchantActivationSteps = ["open-link", "open-app", "accept-in-app"] as const;
export type MerchantActivationStep = (typeof merchantActivationSteps)[number];
export type MerchantActivationProgress = {
  step: MerchantActivationStep;
  state: "done" | "current" | "upcoming";
}[];

/**
 * Progress is shown only for a link the server confirmed as usable; this page can only
 * know that the link was opened, so the app is always the current step.
 */
export function merchantActivationProgress(
  check: MerchantActivationCheck | "checking",
): MerchantActivationProgress | null {
  if (check !== "valid") return null;
  const current = merchantActivationSteps.indexOf("open-app");
  return merchantActivationSteps.map((step, index) => ({
    step,
    state: index < current ? "done" : index === current ? "current" : "upcoming",
  }));
}
