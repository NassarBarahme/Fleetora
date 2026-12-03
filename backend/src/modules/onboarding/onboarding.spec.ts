import {
  deriveOnboarding,
  ONBOARDING_STEPS,
  type OnboardingFacts,
} from './onboarding.js';

const none: OnboardingFacts = {
  headquartersSet: false,
  activeZonesWithFee: 0,
  planZoneTariffs: 0,
  linkedPricedZones: 0,
  activatedDrivers: 0,
  invitedMerchants: 0,
  activeMerchants: 0,
  parcels: 0,
  dismissed: false,
};
const all: OnboardingFacts = {
  headquartersSet: true,
  activeZonesWithFee: 1,
  planZoneTariffs: 0,
  linkedPricedZones: 1,
  activatedDrivers: 2,
  invitedMerchants: 3,
  activeMerchants: 1,
  parcels: 4,
  dismissed: false,
};
const done = (facts: Partial<OnboardingFacts>) =>
  Object.fromEntries(deriveOnboarding({ ...none, ...facts }).steps.map((s) => [s.step, s.done]));

describe('OD-47 deriveOnboarding', () => {
  it('has the five approved steps in order', () => {
    expect(ONBOARDING_STEPS).toEqual(['HEADQUARTERS', 'PRICED_ZONE', 'DRIVER_APP', 'MERCHANT', 'FIRST_PARCEL']);
    expect(deriveOnboarding(none).steps.map((s) => s.step)).toEqual([...ONBOARDING_STEPS]);
  });
  it('a new company has 0 of 5 and the checklist is visible', () => {
    expect(deriveOnboarding(none)).toMatchObject({ completed: 0, total: 5, dismissed: false, visible: true });
  });
  it('each fact completes only its own step', () => {
    expect(done({ headquartersSet: true })).toMatchObject({ HEADQUARTERS: true, PRICED_ZONE: false });
    expect(done({ activatedDrivers: 1 })).toMatchObject({ DRIVER_APP: true, MERCHANT: false });
    expect(done({ invitedMerchants: 1 })).toMatchObject({ MERCHANT: true, FIRST_PARCEL: false });
    expect(done({ parcels: 1 })).toMatchObject({ FIRST_PARCEL: true, HEADQUARTERS: false });
  });
  it('OD-48: a priced zone is an active zone with a fee above zero or any plan tariff, serving a linked town', () => {
    expect(done({ activeZonesWithFee: 1, linkedPricedZones: 1 }).PRICED_ZONE).toBe(true);
    expect(done({ planZoneTariffs: 1, linkedPricedZones: 1 }).PRICED_ZONE).toBe(true);
    expect(done({ activeZonesWithFee: 0, planZoneTariffs: 0 }).PRICED_ZONE).toBe(false);
  });
  it('OD-48/OD-105: a priced zone without a linked town does not complete the step', () => {
    expect(done({ activeZonesWithFee: 2, planZoneTariffs: 3, linkedPricedZones: 0 }).PRICED_ZONE).toBe(false);
    expect(done({ linkedPricedZones: 1 }).PRICED_ZONE).toBe(false);
  });
  it('the merchant step reports activation progress without needing an activation to be done', () => {
    const merchant = deriveOnboarding({ ...none, invitedMerchants: 3, activeMerchants: 1 }).steps.find(
      (s) => s.step === 'MERCHANT',
    );
    expect(merchant).toEqual({ step: 'MERCHANT', done: true, progress: { activated: 1, invited: 3 } });
    expect(
      deriveOnboarding(none).steps.find((s) => s.step === 'MERCHANT')?.progress,
    ).toEqual({ activated: 0, invited: 0 });
  });
  it('only the merchant step carries progress', () => {
    for (const step of deriveOnboarding(all).steps)
      if (step.step !== 'MERCHANT') expect(step).not.toHaveProperty('progress');
  });
  it('counts completed steps', () => {
    expect(deriveOnboarding({ ...none, headquartersSet: true, parcels: 1 }).completed).toBe(2);
    expect(deriveOnboarding({ ...all, activatedDrivers: 0 }).completed).toBe(4);
  });
  it('auto-hides at 5 of 5 (OD-47)', () => {
    expect(deriveOnboarding(all)).toMatchObject({ completed: 5, visible: false, dismissed: false });
  });
  it('a dismissed checklist stays hidden at any progress (OD-49)', () => {
    expect(deriveOnboarding({ ...none, dismissed: true })).toMatchObject({ completed: 0, visible: false, dismissed: true });
  });
  it('negative or fractional counts never complete a step', () => {
    expect(
      deriveOnboarding({ ...none, activeZonesWithFee: -1, planZoneTariffs: 0.5, activatedDrivers: -2, invitedMerchants: 0, parcels: -1 })
        .completed,
    ).toBe(0);
  });
});
