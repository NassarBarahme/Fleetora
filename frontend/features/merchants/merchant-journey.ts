/**
 * OD-50: the merchant journey is derived on the server (`deriveMerchantJourney`); this
 * module only validates it, picks which action is the page's single primary action for
 * the caller's role, and names the tabs. It never re-derives step states.
 */
export const merchantJourneySteps = ["ADDED", "INVITATION", "ACTIVE", "FIRST_PARCEL"] as const;
export type MerchantJourneyStep = (typeof merchantJourneySteps)[number];
const stepStates = ["done", "current", "upcoming"] as const;
export type MerchantJourneyStepState = (typeof stepStates)[number];
export const ownerInvitationStates = ["NONE", "PENDING", "EXPIRED", "REVOKED", "ACCEPTED", "NOT_REQUIRED"] as const;
export type OwnerInvitationState = (typeof ownerInvitationStates)[number];
export const merchantNextActions = ["INVITE", "RESEND", "CREATE_PARCEL", "VIEW_PARCELS"] as const;
export type MerchantNextAction = (typeof merchantNextActions)[number];

export type MerchantJourney = {
  steps: { step: MerchantJourneyStep; state: MerchantJourneyStepState }[];
  invitation: { state: OwnerInvitationState; invitationId: string | null };
  nextAction: MerchantNextAction | null;
};

const includes = <T extends string>(values: readonly T[], value: unknown): value is T =>
  values.some((item) => item === value);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

/** `null` when the server sent no journey (non-admin roles); "invalid" for a broken contract. */
export function parseMerchantJourney(value: unknown): MerchantJourney | null | "invalid" {
  if (value === undefined) return null;
  if (!record(value) || !Array.isArray(value.steps) || !record(value.invitation)) return "invalid";
  if (value.steps.length !== merchantJourneySteps.length) return "invalid";
  const steps: MerchantJourney["steps"] = [];
  for (const [index, item] of value.steps.entries()) {
    if (!record(item) || item.step !== merchantJourneySteps[index] || !includes(stepStates, item.state))
      return "invalid";
    steps.push({ step: merchantJourneySteps[index], state: item.state });
  }
  if (steps.filter((step) => step.state === "current").length > 1) return "invalid";
  const { state, invitationId } = value.invitation;
  if (!includes(ownerInvitationStates, state)) return "invalid";
  if (invitationId !== null && !uuid(invitationId)) return "invalid";
  const nextAction = value.nextAction ?? null;
  if (nextAction !== null && !includes(merchantNextActions, nextAction)) return "invalid";
  // A resend needs the invitation it replaces.
  if (nextAction === "RESEND" && invitationId === null) return "invalid";
  return { steps, invitation: { state, invitationId }, nextAction };
}

export type MerchantPrimaryAction = MerchantNextAction | "EDIT";
/** The page's one primary action: the journey's next step if this role may take it, else Edit. */
export function merchantPrimaryAction(
  next: MerchantNextAction | null,
  can: { manageMerchants: boolean; manageParcels: boolean; manageInvitations: boolean },
): MerchantPrimaryAction | null {
  const allowed =
    next === "VIEW_PARCELS" ||
    (next === "CREATE_PARCEL" && can.manageParcels) ||
    ((next === "INVITE" || next === "RESEND") && can.manageInvitations);
  if (next && allowed) return next;
  return can.manageMerchants ? "EDIT" : null;
}

export const merchantDetailTabs = ["overview", "access", "terms", "parcels", "finance"] as const;
export type MerchantDetailTab = (typeof merchantDetailTabs)[number];
export function isMerchantDetailTab(value: unknown): value is MerchantDetailTab {
  return includes(merchantDetailTabs, value);
}
/**
 * OD-14: Operations sees the profile only; invitations are Company Admin data; finance
 * follows the viewFinance capability. Terms stay visible to every other staff role.
 */
export function visibleMerchantTabs(role: string, viewFinance: boolean): MerchantDetailTab[] {
  return merchantDetailTabs.filter((tab) =>
    tab === "access"
      ? role === "COMPANY_ADMIN"
      : tab === "terms"
        ? role !== "OPERATIONS"
        : tab === "finance"
          ? viewFinance
          : true,
  );
}

/** Header status uses the merchant list's groups (OD-43): paused first, then activation. */
export function merchantStatusKey(merchant: {
  active: unknown;
  activationStatus: unknown;
}): "PAUSED" | "ACTIVE" | "PENDING_ACTIVATION" {
  if (merchant.active === false) return "PAUSED";
  return merchant.activationStatus === "ACTIVE" ? "ACTIVE" : "PENDING_ACTIVATION";
}
