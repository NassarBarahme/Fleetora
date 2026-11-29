import { BUSINESS_TIME_ZONE, formatDateTime } from "@/lib/date-time";
import type { Locale } from "@/lib/i18n";

/** Pickup times in the active language and Asia/Hebron, to the minute (no seconds). */
export function formatPickupTime(value: string | null | undefined, locale: Locale) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  // OD-34: pickup windows display in Asia/Hebron.
  return formatDateTime(value, locale, BUSINESS_TIME_ZONE);
}

/** A window reads as one range, or a single "—" when it has not been set. */
export function formatPickupWindow(
  from: string | null | undefined,
  to: string | null | undefined,
  locale: Locale,
) {
  if (!from && !to) return "—";
  return `${formatPickupTime(from, locale)} – ${formatPickupTime(to, locale)}`;
}
