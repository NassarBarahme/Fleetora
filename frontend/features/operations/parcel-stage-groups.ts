import type { TranslationKey } from "@/lib/i18n";
import type { ParcelListStatus } from "./parcels-list";

/**
 * OD-35: the single stage grouping of reachable parcel statuses. The Parcels
 * list status filter and the Today's work pipeline both use this definition.
 */
export const PARCEL_STATUS_GROUPS: readonly { label: TranslationKey; statuses: readonly ParcelListStatus[] }[] = [
  { label: "Intake", statuses: ["CREATED", "RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE"] },
  { label: "Delivery", statuses: ["ASSIGNED", "OUT_FOR_DELIVERY", "FAILED_DELIVERY"] },
  { label: "Returns", statuses: ["RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE"] },
  { label: "Closed", statuses: ["DELIVERED", "RETURNED_TO_MERCHANT", "CANCELLED"] },
];
export type ParcelStatusGroup = (typeof PARCEL_STATUS_GROUPS)[number];

/**
 * Open OD-31 states that need action: failed delivery and return started.
 * Cancellation is terminal, so it never flags a group.
 */
export const ATTENTION_STATUSES: readonly ParcelListStatus[] = ["FAILED_DELIVERY", "RETURN_IN_PROGRESS"];

/** null = All; undefined = a selection spanning several groups (no group tab is active). */
export function activeStatusGroup(statuses: readonly ParcelListStatus[]): ParcelStatusGroup | null | undefined {
  if (!statuses.length) return null;
  return PARCEL_STATUS_GROUPS.find((group) => statuses.every((status) => group.statuses.includes(status)));
}
/** Chip toggle within one group; the result is in stage order and never empty. */
export function toggleGroupStatus(group: ParcelStatusGroup, current: readonly ParcelListStatus[], status: ParcelListStatus): ParcelListStatus[] {
  const whole = group.statuses.every((item) => current.includes(item));
  const next = whole ? [status] : current.includes(status) ? current.filter((item) => item !== status) : [...current, status];
  return group.statuses.filter((item) => (next.length ? next : group.statuses).includes(item));
}
export function groupCount(group: ParcelStatusGroup, counts: Record<string, number>): number {
  return group.statuses.reduce((sum, status) => sum + (counts[status] ?? 0), 0);
}
export function groupNeedsAttention(group: ParcelStatusGroup, counts: Record<string, number>): boolean {
  return group.statuses.some((status) => ATTENTION_STATUSES.includes(status) && (counts[status] ?? 0) > 0);
}
