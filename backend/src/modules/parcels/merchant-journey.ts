/**
 * OD-50: the merchant journey shown on merchant details. One pure definition of the
 * steps, their states and the single next action; the HTTP response and the web UI
 * consume its result and never re-derive it.
 */
export const MERCHANT_JOURNEY_STEPS = [
  'ADDED',
  'INVITATION',
  'ACTIVE',
  'FIRST_PARCEL',
] as const;
export type MerchantJourneyStep = (typeof MERCHANT_JOURNEY_STEPS)[number];
export type MerchantJourneyStepState = 'done' | 'current' | 'upcoming';
export type OwnerInvitationState =
  | 'NONE'
  | 'PENDING'
  | 'EXPIRED'
  | 'REVOKED'
  | 'ACCEPTED'
  | 'NOT_REQUIRED';
export type MerchantNextAction =
  | 'INVITE'
  | 'RESEND'
  | 'CREATE_PARCEL'
  | 'VIEW_PARCELS';

export type OwnerInvitation = {
  state: OwnerInvitationState;
  invitationId: string | null;
};
/** One OWNER invitation row, newest first, reduced to the facts the journey needs. */
export type OwnerInvitationFact = {
  id: string;
  accepted: boolean;
  revoked: boolean;
  expired: boolean;
};
export type MerchantJourneyInput = {
  activationStatus: string;
  legacyActivation: boolean;
  /** `active=false` is the OD-43 pause flag; a paused merchant cannot be invited. */
  active: boolean;
  invitation: OwnerInvitation;
  parcels: number;
};
export type MerchantJourney = {
  steps: { step: MerchantJourneyStep; state: MerchantJourneyStepState }[];
  invitation: OwnerInvitation;
  nextAction: MerchantNextAction | null;
};

/** The invitation that describes the merchant: accepted, else newest usable, else newest. */
export function ownerInvitationState(
  newestFirst: readonly OwnerInvitationFact[],
): OwnerInvitation {
  const accepted = newestFirst.find((row) => row.accepted);
  if (accepted) return { state: 'ACCEPTED', invitationId: accepted.id };
  const usable = newestFirst.find((row) => !row.revoked && !row.expired);
  if (usable) return { state: 'PENDING', invitationId: usable.id };
  const newest = newestFirst[0];
  if (!newest) return { state: 'NONE', invitationId: null };
  return {
    state: newest.revoked ? 'REVOKED' : 'EXPIRED',
    invitationId: newest.id,
  };
}

export function deriveMerchantJourney(
  input: MerchantJourneyInput,
): MerchantJourney {
  const active = input.activationStatus === 'ACTIVE';
  // Acceptance and activation are one atomic transition (OD-13), so an ACTIVE
  // merchant has accepted, unless it was grandfathered without an invitation.
  const invitation: OwnerInvitation = active
    ? input.legacyActivation
      ? { state: 'NOT_REQUIRED', invitationId: null }
      : {
          state: 'ACCEPTED',
          invitationId:
            input.invitation.state === 'ACCEPTED'
              ? input.invitation.invitationId
              : null,
        }
    : input.invitation;
  const invited =
    active ||
    invitation.state === 'PENDING' ||
    invitation.state === 'ACCEPTED';
  const hasParcels = input.parcels > 0;
  const state: Record<MerchantJourneyStep, MerchantJourneyStepState> = {
    ADDED: 'done',
    INVITATION: invited ? 'done' : 'current',
    ACTIVE: active ? 'done' : invited ? 'current' : 'upcoming',
    FIRST_PARCEL: hasParcels ? 'done' : active ? 'current' : 'upcoming',
  };
  return {
    steps: MERCHANT_JOURNEY_STEPS.map((step) => ({ step, state: state[step] })),
    invitation,
    nextAction: nextAction(input, active, invitation.state, hasParcels),
  };
}

function nextAction(
  input: MerchantJourneyInput,
  active: boolean,
  invitation: OwnerInvitationState,
  hasParcels: boolean,
): MerchantNextAction | null {
  if (active) {
    if (hasParcels) return 'VIEW_PARCELS';
    return input.active ? 'CREATE_PARCEL' : null;
  }
  if (!input.active) return null;
  if (invitation === 'PENDING' || invitation === 'EXPIRED') return 'RESEND';
  if (invitation === 'NONE' || invitation === 'REVOKED') return 'INVITE';
  return null;
}
