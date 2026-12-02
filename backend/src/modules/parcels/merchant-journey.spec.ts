import {
  deriveMerchantJourney,
  MERCHANT_JOURNEY_STEPS,
  ownerInvitationState,
  type MerchantJourneyInput,
  type OwnerInvitationFact,
} from './merchant-journey.js';

const base: MerchantJourneyInput = {
  activationStatus: 'PENDING',
  legacyActivation: false,
  active: true,
  invitation: { state: 'NONE', invitationId: null },
  parcels: 0,
};
const states = (input: Partial<MerchantJourneyInput>) =>
  deriveMerchantJourney({ ...base, ...input }).steps.map((step) => step.state);
const fact = (
  id: string,
  over: Partial<OwnerInvitationFact> = {},
): OwnerInvitationFact => ({ id, accepted: false, revoked: false, expired: false, ...over });

describe('OD-50 ownerInvitationState', () => {
  it('is NONE without invitations', () => {
    expect(ownerInvitationState([])).toEqual({ state: 'NONE', invitationId: null });
  });
  it('prefers an accepted invitation over everything else', () => {
    expect(
      ownerInvitationState([fact('new'), fact('old', { accepted: true })]),
    ).toEqual({ state: 'ACCEPTED', invitationId: 'old' });
  });
  it('prefers the newest usable invitation over newer expired or revoked ones', () => {
    expect(
      ownerInvitationState([
        fact('revoked', { revoked: true }),
        fact('expired', { expired: true }),
        fact('pending'),
        fact('older-pending'),
      ]),
    ).toEqual({ state: 'PENDING', invitationId: 'pending' });
  });
  it('reports the newest invitation when none is usable', () => {
    expect(
      ownerInvitationState([fact('a', { expired: true }), fact('b', { revoked: true })]),
    ).toEqual({ state: 'EXPIRED', invitationId: 'a' });
    expect(
      ownerInvitationState([fact('b', { revoked: true, expired: true }), fact('a', { expired: true })]),
    ).toEqual({ state: 'REVOKED', invitationId: 'b' });
  });
});

describe('OD-50 deriveMerchantJourney', () => {
  it('has the four approved steps in order', () => {
    expect(MERCHANT_JOURNEY_STEPS).toEqual(['ADDED', 'INVITATION', 'ACTIVE', 'FIRST_PARCEL']);
    expect(deriveMerchantJourney(base).steps.map((step) => step.step)).toEqual([
      ...MERCHANT_JOURNEY_STEPS,
    ]);
  });
  it('a new PENDING merchant without an invitation must be invited', () => {
    expect(states({})).toEqual(['done', 'current', 'upcoming', 'upcoming']);
    expect(deriveMerchantJourney(base).nextAction).toBe('INVITE');
  });
  it('a pending invitation waits for the owner and can be resent', () => {
    const journey = deriveMerchantJourney({
      ...base,
      invitation: { state: 'PENDING', invitationId: 'i1' },
    });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'upcoming']);
    expect(journey.nextAction).toBe('RESEND');
    expect(journey.invitation).toEqual({ state: 'PENDING', invitationId: 'i1' });
  });
  it('an expired invitation is shown honestly and resent', () => {
    const journey = deriveMerchantJourney({
      ...base,
      invitation: { state: 'EXPIRED', invitationId: 'i1' },
    });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'current', 'upcoming', 'upcoming']);
    expect(journey.nextAction).toBe('RESEND');
  });
  it('a revoked invitation needs a new invitation', () => {
    const journey = deriveMerchantJourney({
      ...base,
      invitation: { state: 'REVOKED', invitationId: 'i1' },
    });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'current', 'upcoming', 'upcoming']);
    expect(journey.nextAction).toBe('INVITE');
  });
  it('a paused PENDING merchant cannot be invited, so there is no next action', () => {
    for (const state of ['NONE', 'PENDING', 'EXPIRED', 'REVOKED'] as const)
      expect(
        deriveMerchantJourney({ ...base, active: false, invitation: { state, invitationId: null } })
          .nextAction,
      ).toBeNull();
  });
  it('an ACTIVE merchant without parcels is waiting for its first parcel', () => {
    const journey = deriveMerchantJourney({
      ...base,
      activationStatus: 'ACTIVE',
      invitation: { state: 'ACCEPTED', invitationId: 'i1' },
    });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current']);
    expect(journey.nextAction).toBe('CREATE_PARCEL');
  });
  it('an ACTIVE merchant with parcels has completed the journey', () => {
    const journey = deriveMerchantJourney({
      ...base,
      activationStatus: 'ACTIVE',
      invitation: { state: 'ACCEPTED', invitationId: 'i1' },
      parcels: 3,
    });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
    expect(journey.nextAction).toBe('VIEW_PARCELS');
  });
  it('a paused ACTIVE merchant gets no create action but keeps its parcels link', () => {
    expect(
      deriveMerchantJourney({ ...base, activationStatus: 'ACTIVE', active: false }).nextAction,
    ).toBeNull();
    expect(
      deriveMerchantJourney({ ...base, activationStatus: 'ACTIVE', active: false, parcels: 1 })
        .nextAction,
    ).toBe('VIEW_PARCELS');
  });
  it('legacy ACTIVE merchants never needed an invitation', () => {
    const journey = deriveMerchantJourney({
      ...base,
      activationStatus: 'ACTIVE',
      legacyActivation: true,
    });
    expect(journey.invitation).toEqual({ state: 'NOT_REQUIRED', invitationId: null });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current']);
  });
  it('an ACTIVE merchant reports an accepted invitation even when older rows were revoked', () => {
    expect(
      deriveMerchantJourney({
        ...base,
        activationStatus: 'ACTIVE',
        invitation: { state: 'REVOKED', invitationId: 'old' },
      }).invitation.state,
    ).toBe('ACCEPTED');
  });
  it('parcels stored before OD-13 on a PENDING merchant mark the parcel step done without claiming activation', () => {
    const journey = deriveMerchantJourney({ ...base, parcels: 2 });
    expect(journey.steps.map((s) => s.state)).toEqual(['done', 'current', 'upcoming', 'done']);
    expect(journey.nextAction).toBe('INVITE');
  });
  it('unknown activation states are treated as not active', () => {
    expect(states({ activationStatus: 'SOMETHING' })).toEqual([
      'done',
      'current',
      'upcoming',
      'upcoming',
    ]);
  });
});
