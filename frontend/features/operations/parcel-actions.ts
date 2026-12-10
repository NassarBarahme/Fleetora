import type { TranslationKey } from "@/lib/i18n";
import type { DeliveryConflictCode, ParcelRowActions } from "./operations-contract";
import { PARCEL_STATUS_GROUPS } from "./parcel-stage-groups";

export type ParcelActionContext = {
  status: string;
  /** Server rules for this parcel and role (backend `rowActions`). */
  actions: ParcelRowActions;
  permissions: Record<string, boolean>;
  /** Staff edit is allowed (new, zone-priced parcel and manageParcels). */
  editable: boolean;
  /** OD-156: delivery needs the collection; only the server decides who may record it. */
  deliveryRequiresCollection?: boolean;
};
export type ParcelAction =
  | { kind: "transition"; label: TranslationKey; status: string }
  | { kind: "statusChange"; label: TranslationKey; statuses: string[] }
  | { kind: "assign"; label: TranslationKey }
  | { kind: "attempt"; label: TranslationKey }
  | { kind: "deliverWithCollection"; label: TranslationKey }
  | { kind: "advanceReturn"; label: TranslationKey; status: string }
  | { kind: "startReturn"; label: TranslationKey }
  | { kind: "location"; label: TranslationKey }
  | { kind: "edit"; label: TranslationKey };

const CLOSED = ["DELIVERED", "RETURNED_TO_MERCHANT", "CANCELLED"];

/**
 * OD-37 approved table: the next forward lifecycle step for each status.
 * "Out for delivery" by Admin/Operations is an interim fallback until the
 * driver app (Phase 6).
 */
export function parcelPrimaryAction({ status, actions, permissions, deliveryRequiresCollection }: ParcelActionContext): ParcelAction | null {
  const transition = (target: string, label: TranslationKey): ParcelAction | null =>
    actions.transitions.includes(target) ? { kind: "transition", label, status: target } : null;
  switch (status) {
    case "CREATED":
      return transition("RECEIVED_FROM_MERCHANT", "Receive from merchant");
    case "RECEIVED_FROM_MERCHANT":
      return transition("AT_WAREHOUSE", "Move to warehouse");
    case "AT_WAREHOUSE":
      return actions.assign ? { kind: "assign", label: "Assign driver" } : null;
    case "ASSIGNED":
      return transition("OUT_FOR_DELIVERY", "Out for delivery");
    case "OUT_FOR_DELIVERY":
      // OD-156: the server offers DELIVERED here only to a Company Admin.
      if (deliveryRequiresCollection && actions.transitions.includes("DELIVERED"))
        return { kind: "deliverWithCollection", label: "Confirm delivery and record collection" };
      return permissions.manageParcels ? { kind: "attempt", label: "Record attempt" } : null;
    case "FAILED_DELIVERY":
      return transition("OUT_FOR_DELIVERY", "Out for delivery again");
    case "RETURN_IN_PROGRESS":
      return actions.advanceReturn ? { kind: "advanceReturn", label: "Confirm warehouse receipt", status: "RETURNED_TO_WAREHOUSE" } : null;
    case "RETURNED_TO_WAREHOUSE":
      return actions.advanceReturn ? { kind: "advanceReturn", label: "Confirm merchant handoff", status: "RETURNED_TO_MERCHANT" } : null;
    default:
      return null;
  }
}

/** Every other action the server allows, in a stable order, never repeating the primary. */
export function parcelMenuActions(context: ParcelActionContext): ParcelAction[] {
  const { status, actions, permissions, editable } = context;
  const primary = parcelPrimaryAction(context);
  const items: ParcelAction[] = [];
  if (editable) items.push({ kind: "edit", label: "Edit parcel" });
  const statuses = actions.transitions.filter(
    (target) =>
      !(primary?.kind === "transition" && primary.status === target) &&
      // OD-156: a plain DELIVERED would be refused without the collection.
      !(context.deliveryRequiresCollection && target === "DELIVERED"),
  );
  if (statuses.length) items.push({ kind: "statusChange", label: "Change status", statuses });
  if (actions.assign && primary?.kind !== "assign") items.push({ kind: "assign", label: "Assign parcel" });
  if (permissions.manageParcels && status === "OUT_FOR_DELIVERY" && primary?.kind !== "attempt") items.push({ kind: "attempt", label: "Record attempt" });
  if ((permissions.manageParcels || permissions.warehouseOperations) && !CLOSED.includes(status))
    items.push({ kind: "location", label: "Record custody / location" });
  if (actions.startReturn) items.push({ kind: "startReturn", label: "Initiate return" });
  if (actions.advanceReturn && primary?.kind !== "advanceReturn")
    items.push({
      kind: "advanceReturn",
      label: status === "RETURN_IN_PROGRESS" ? "Confirm warehouse receipt" : "Confirm merchant handoff",
      status: status === "RETURN_IN_PROGRESS" ? "RETURNED_TO_WAREHOUSE" : "RETURNED_TO_MERCHANT",
    });
  return items;
}

export type ProgressStep = { label: TranslationKey; state: "done" | "current" | "upcoming" };
const group = (status: string) => PARCEL_STATUS_GROUPS.find((item) => (item.statuses as readonly string[]).includes(status));

/**
 * OD-35 stages as a read-only progress line. A return replaces Delivery; a
 * cancellation goes straight from Intake to Closed. Legacy statuses have no line.
 */
export function parcelProgress(status: string): ProgressStep[] | null {
  const current = group(status);
  if (!current) return null;
  if (status === "CANCELLED") return [{ label: "Intake", state: "done" }, { label: "Closed", state: "current" }];
  const middle: TranslationKey = current.label === "Returns" || status === "RETURNED_TO_MERCHANT" ? "Returns" : "Delivery";
  const order: TranslationKey[] = ["Intake", middle, "Closed"];
  const index = order.indexOf(current.label === "Returns" ? "Returns" : current.label);
  return order.map((label, position) => ({ label, state: position < index ? "done" : position === index ? "current" : "upcoming" }));
}

/** OD-156: what each refused COD delivery tells the user. */
export const DELIVERY_CONFLICT_MESSAGES: Record<DeliveryConflictCode, TranslationKey> = {
  AMOUNT_MISMATCH: "The amount to collect has changed. Refresh the parcel and try again.",
  COLLECTION_EXISTS: "A collection is already recorded for this parcel. Refresh the parcel.",
  IDEMPOTENCY_KEY_REUSED: "This request was already sent with different details. Close the dialog and start again.",
  COD_REQUIRED: "This delivery needs the collection recorded by the company admin. Open the parcel to confirm delivery and record the collection.",
};
