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
