/**
 * OD-47/OD-48/OD-49: the Company Admin "Get started" checklist. The single place that
 * turns server facts into steps; the endpoint returns its result and the web app only
 * renders it. Phase 4 may redefine a priced zone here (OD-48).
 */
export const ONBOARDING_STEPS = [
  'HEADQUARTERS',
  'PRICED_ZONE',
  'DRIVER_APP',
  'MERCHANT',
  'FIRST_PARCEL',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export type OnboardingFacts = {
  headquartersSet: boolean;
  /** Active delivery zones whose base fee is above zero. */
  activeZonesWithFee: number;
  planZoneTariffs: number;
  /** OD-48/OD-105: zones priced as above that also serve at least one linked town. */
  linkedPricedZones: number;
  /** Drivers with a linked account whose login is active (same rule as OD-44). */
  activatedDrivers: number;
  /** Merchants with an owner invitation, or already ACTIVE. */
  invitedMerchants: number;
  activeMerchants: number;
  parcels: number;
  dismissed: boolean;
};

export type OnboardingStatus = {
  steps: {
    step: OnboardingStep;
    done: boolean;
    progress?: { activated: number; invited: number };
  }[];
  completed: number;
  total: number;
  dismissed: boolean;
  visible: boolean;
};

const some = (count: number) => Number.isInteger(count) && count > 0;
const count = (value: number) => (Number.isInteger(value) && value > 0 ? value : 0);

export function deriveOnboarding(facts: OnboardingFacts): OnboardingStatus {
  const done: Record<OnboardingStep, boolean> = {
    HEADQUARTERS: facts.headquartersSet,
    // OD-48: the company can actually price a parcel, to a town it has linked (OD-105).
    PRICED_ZONE:
      (some(facts.activeZonesWithFee) || some(facts.planZoneTariffs)) && some(facts.linkedPricedZones),
    DRIVER_APP: some(facts.activatedDrivers),
    MERCHANT: some(facts.invitedMerchants),
    FIRST_PARCEL: some(facts.parcels),
  };
  const steps: OnboardingStatus['steps'] = ONBOARDING_STEPS.map((step) =>
    step === 'MERCHANT'
      ? {
          step,
          done: done[step],
          progress: {
            activated: count(facts.activeMerchants),
            invited: count(facts.invitedMerchants),
          },
        }
      : { step, done: done[step] },
  );
  const completed = steps.filter((step) => step.done).length;
  const total = ONBOARDING_STEPS.length;
  return {
    steps,
    completed,
    total,
    dismissed: facts.dismissed,
    visible: !facts.dismissed && completed < total,
  };
}
