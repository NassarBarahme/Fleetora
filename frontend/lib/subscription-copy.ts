import type { SubscriptionReadOnly } from "@/lib/api/subscription-read-only";
import type { SessionRole, SessionSubscription } from "@/lib/auth/session.types";
import type { Locale, TranslationKey } from "@/lib/i18n";
import { formatDate } from "@/lib/date-time";

/** OD-98: subscription banner and read-only refusal copy (AR/EN, dd/MM/yyyy Latin dates). */
export const subscriptionEnglish = {
  "Your subscription ended on {endsOn}. Everything still works until {graceEndsOn}; the company becomes read-only on {readOnlySince}. Contact the Fleetora platform team to renew the plan.":
    "Your subscription ended on {endsOn}. Everything still works until {graceEndsOn}; the company becomes read-only on {readOnlySince}. Contact the Fleetora platform team to renew the plan.",
  "Your company is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.":
    "Your company is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.",
  "The company cannot accept new requests right now. Existing parcels continue — please contact the company.":
    "The company cannot accept new requests right now. Existing parcels continue — please contact the company.",
  "Your company's subscription ended on {endedOn} and is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.":
    "Your company's subscription ended on {endedOn} and is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.",
  "The company cannot accept this change right now — please contact the company":
    "The company cannot accept this change right now — please contact the company",
} as const;

type SubscriptionMessage = keyof typeof subscriptionEnglish;

export const subscriptionArabic: Record<SubscriptionMessage, string> = {
  "Your subscription ended on {endsOn}. Everything still works until {graceEndsOn}; the company becomes read-only on {readOnlySince}. Contact the Fleetora platform team to renew the plan.":
    "انتهى اشتراك شركتك في {endsOn}. يستمر كل شيء بالعمل حتى {graceEndsOn}، وتصبح الشركة للقراءة فقط في {readOnlySince}. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  "Your company is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.":
    "شركتك للقراءة فقط منذ {readOnlySince}. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة طرود أو تجار أو سائقين أو أعضاء فريق جدد. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  "The company cannot accept new requests right now. Existing parcels continue — please contact the company.":
    "لا تستطيع الشركة قبول طلبات جديدة حاليًا. تستمر الطرود الحالية — يرجى التواصل مع الشركة.",
  "Your company's subscription ended on {endedOn} and is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.":
    "انتهى اشتراك شركتك في {endedOn} وأصبحت للقراءة فقط منذ {readOnlySince}. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة سجلات جديدة. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  "The company cannot accept this change right now — please contact the company":
    "لا تستطيع الشركة قبول هذا التغيير حاليًا — يرجى التواصل مع الشركة",
};

type Translate = (key: TranslationKey, values?: Record<string, string | number>) => string;

/** OD-98: the message for a refused write; dates only when the backend sent them (company users). */
export function readOnlyRefusal(readOnly: SubscriptionReadOnly, locale: Locale, t: Translate): string {
  if (readOnly.endedOn === null)
    return t("The company cannot accept this change right now — please contact the company");
  return t(
    "Your company's subscription ended on {endedOn} and is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.",
    { endedOn: formatDate(readOnly.endedOn, locale), readOnlySince: formatDate(readOnly.readOnlySince, locale) },
  );
}

export type SubscriptionBanner = { tone: "warning" | "danger"; text: string };

/**
 * OD-98 SubscriptionBanner (DESIGN_SYSTEM.md): GRACE warns company users with the
 * read-only date; READ_ONLY says what works, what is blocked and whom to contact.
 * Merchant users never see plan details (OD-91): nothing in GRACE, the company to
 * contact in READ_ONLY. Nothing while ACTIVE or when the phase is unknown.
 */
export function subscriptionBanner(
  subscription: SessionSubscription | undefined,
  role: SessionRole,
  locale: Locale,
  t: Translate,
): SubscriptionBanner | null {
  if (!subscription || subscription.phase === "ACTIVE") return null;
  if (role === "MERCHANT")
    return subscription.phase === "READ_ONLY"
      ? { tone: "danger", text: t("The company cannot accept new requests right now. Existing parcels continue — please contact the company.") }
      : null;
  const { endsOn, graceEndsOn, readOnlySince } = subscription;
  if (!readOnlySince) return null;
  if (subscription.phase === "READ_ONLY")
    return {
      tone: "danger",
      text: t(
        "Your company is read-only since {readOnlySince}. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.",
        { readOnlySince: formatDate(readOnlySince, locale) },
      ),
    };
  if (!endsOn || !graceEndsOn) return null;
  return {
    tone: "warning",
    text: t(
      "Your subscription ended on {endsOn}. Everything still works until {graceEndsOn}; the company becomes read-only on {readOnlySince}. Contact the Fleetora platform team to renew the plan.",
      { endsOn: formatDate(endsOn, locale), graceEndsOn: formatDate(graceEndsOn, locale), readOnlySince: formatDate(readOnlySince, locale) },
    ),
  };
}
