import type { TranslationKey } from "@/lib/i18n";

/** OD-234: turning the custody switch on changes what drivers can do, so it asks first. */
export const custodyNeedsConfirmation = (next: boolean) => next;

/**
 * The message for a save outcome. `readOnly` is the shared OD-98 refusal of a
 * 409 (subscription read-only), which is not a revision conflict.
 */
export function custodySaveMessage(status: string, next: boolean, readOnly = false): TranslationKey {
  if (status === "ready") return next ? "custody.savedOn" : "custody.savedOff";
  if (status === "conflict") return readOnly ? "custody.readOnlyCompany" : "custody.conflict";
  if (status === "forbidden") return "custody.forbidden";
  return "custody.unavailable";
}
