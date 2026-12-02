"use client";
import { Stepper } from "@/components/ui/stepper";
import type {
  MerchantJourney,
  MerchantJourneyStep,
  OwnerInvitationState,
} from "@/features/merchants/merchant-journey";
import { useLocale, type TranslationKey } from "@/lib/i18n";

const invitationLabel: Record<OwnerInvitationState, TranslationKey> = {
  NONE: "merchantDetail.step.INVITATION.NONE",
  PENDING: "merchantDetail.step.INVITATION.PENDING",
  EXPIRED: "merchantDetail.step.INVITATION.EXPIRED",
  REVOKED: "merchantDetail.step.INVITATION.REVOKED",
  ACCEPTED: "merchantDetail.step.INVITATION.ACCEPTED",
  NOT_REQUIRED: "merchantDetail.step.INVITATION.NOT_REQUIRED",
};
const stepLabel: Record<Exclude<MerchantJourneyStep, "INVITATION">, TranslationKey> = {
  ADDED: "merchantDetail.step.ADDED",
  ACTIVE: "merchantDetail.step.ACTIVE",
  FIRST_PARCEL: "merchantDetail.step.FIRST_PARCEL",
};

function nextHint(journey: MerchantJourney, paused: boolean): TranslationKey | null {
  switch (journey.nextAction) {
    case "INVITE":
      return "merchantDetail.next.INVITE";
    case "RESEND":
      return journey.invitation.state === "EXPIRED"
        ? "merchantDetail.next.RESEND.EXPIRED"
        : "merchantDetail.next.RESEND.PENDING";
    case "CREATE_PARCEL":
      return "merchantDetail.next.CREATE_PARCEL";
    case "VIEW_PARCELS":
      return "merchantDetail.next.VIEW_PARCELS";
    case null:
      return paused ? "merchantDetail.next.PAUSED" : null;
  }
}

/** OD-50: read-only journey; steps and the next action come from the server. */
export function MerchantJourneyCard({
  journey,
  paused,
}: {
  journey: MerchantJourney;
  paused: boolean;
}) {
  const { t } = useLocale();
  const hint = nextHint(journey, paused);
  return (
    <div className="mb-6 space-y-4 rounded-lg border bg-surface p-5">
      <Stepper
        label={t("merchantDetail.journey")}
        steps={journey.steps.map(({ step, state }) => ({
          label: t(step === "INVITATION" ? invitationLabel[journey.invitation.state] : stepLabel[step]),
          state,
        }))}
        stateLabels={{
          done: t("merchantDetail.stepDone"),
          current: t("merchantDetail.stepCurrent"),
          upcoming: t("merchantDetail.stepUpcoming"),
        }}
      />
      {hint && <p className="text-sm text-muted-foreground">{t(hint)}</p>}
    </div>
  );
}
