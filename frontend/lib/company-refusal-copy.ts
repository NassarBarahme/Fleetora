import type { CompanyRefusal } from "@/lib/api/company-refusal";
import type { Locale, TranslationKey } from "@/lib/i18n";
import { planLimitMessages } from "@/lib/plan-limit-copy";
import { readOnlyRefusal } from "@/lib/subscription-copy";

type Translate = (key: TranslationKey, values?: Record<string, string | number>) => string;

/** OD-90/OD-98: the single AR/EN message for a refusal, the same for every form. */
export function refusalMessage(
  refusal: CompanyRefusal,
  locale: Locale,
  t: Translate,
): string {
  return refusal.code === "SUBSCRIPTION_READ_ONLY"
    ? readOnlyRefusal(refusal.readOnly, locale, t)
    : t(planLimitMessages[refusal.limit.limit], {
        used: refusal.limit.used,
        max: refusal.limit.max,
      });
}
