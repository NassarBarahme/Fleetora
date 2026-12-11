import { formatDateTime } from "@/lib/date-time";
import {
  translate,
  translateMessage,
  type Locale,
  type TranslationKey,
} from "@/lib/i18n";
import { displayMoney } from "./money";
import type { HistoryActor, HistoryEvent } from "./operations-contract";
import { stateLabelKey } from "./state-labels";

/** One readable history entry: a sentence, optional details and field changes. */
export type HistoryLine = {
  sentence: string;
  details: string[];
  changes: { label: string; from: string; to: string }[];
  status: string | null;
};

const roles: Record<string, TranslationKey> = {
  PLATFORM_ADMIN: "Platform administrator",
  COMPANY_ADMIN: "Company administrator",
  OPERATIONS: "Operations staff",
  WAREHOUSE: "Warehouse staff",
  ACCOUNTANT: "Accountant",
  DRIVER: "Driver",
  MERCHANT: "Merchant",
};
const fields: Record<string, TranslationKey> = {
  recipientName: "Recipient name",
  recipientPhone: "Recipient phone",
  secondaryPhone: "Secondary phone",
  city: "City / region",
  destination: "Delivery address",
  description: "Parcel description",
  pieces: "Pieces",
  weight: "Weight (kg)",
  merchantReference: "Merchant reference",
  customerNotes: "Customer notes",
  instructions: "Delivery instructions",
  notes: "Internal notes",
  collectionMode: "Collection mode",
  finalCustomerAmount: "Final customer payable",
  priority: "Priority",
  scheduledAt: "Scheduled delivery",
};
const statusSentences: Record<string, TranslationKey> = {
  RECEIVED_FROM_MERCHANT: "Parcel received from the merchant by {actor}.",
  AT_WAREHOUSE: "Parcel received at the warehouse by {actor}.",
  OUT_FOR_DELIVERY: "Parcel sent out for delivery by {actor}.",
  DELIVERED: "Delivery recorded by {actor}.",
  FAILED_DELIVERY: "Failed delivery attempt recorded by {actor}.",
  RETURN_IN_PROGRESS: "Return started by {actor}.",
  RETURNED_TO_WAREHOUSE: "Returned parcel received at the warehouse by {actor}.",
  RETURNED_TO_MERCHANT: "Parcel returned to the merchant by {actor}.",
  CANCELLED: "Parcel cancelled by {actor}.",
};
const eventSentences: Record<string, TranslationKey> = {
  PARCEL_CREATED: "Parcel created by {actor}.",
  MERCHANT_PARCEL_CREATED: "Parcel created by {actor}.",
  PARCEL_EDITED: "Parcel details edited by {actor}.",
  MERCHANT_PARCEL_EDITED: "Parcel details edited by {actor}.",
  MERCHANT_PARCEL_CANCELLED: "Parcel cancelled by {actor}.",
  COD_COLLECTED: "COD collection recorded by {actor}.",
  CASH_REMITTED: "Cash remittance recorded by {actor}.",
  PICKUP_REQUESTED: "Pickup requested by {actor}.",
  PHYSICAL_RECEIPT_CONFIRMED: "Physical receipt confirmed by {actor}.",
  MERCHANT_AMEND_REQUESTED: "Amendment requested by {actor}.",
  MERCHANT_CANCEL_REQUESTED: "Cancellation requested by {actor}.",
  MERCHANT_REQUEST_APPROVED: "Merchant request approved by {actor}.",
  MERCHANT_REQUEST_REJECTED: "Merchant request rejected by {actor}.",
};

// Unicode isolates keep Latin names and numbers readable inside Arabic text.
const isolate = (text: string) => `⁨${text}⁩`;

export function actorText(actor: HistoryActor | null, locale: Locale) {
  if (!actor) return translate(locale, "System");
  const role = roles[actor.role];
  return role
    ? translate(locale, "{name} ({role})", {
        name: isolate(actor.name),
        role: translate(locale, role),
      })
    : isolate(actor.name);
}
function codeText(value: string, locale: Locale) {
  const key = stateLabelKey(value);
  return key ? translate(locale, key) : value;
}
function changeValue(
  field: string,
  value: string | null,
  locale: Locale,
  currency: string,
) {
  if (value === null) return "—";
  if (field === "collectionMode")
    return value === "COD"
      ? translate(locale, "Cash on delivery")
      : value === "PREPAID"
        ? translate(locale, "Prepaid (nothing to collect)")
        : value;
  if (field === "priority") return codeText(value, locale);
  if (field === "scheduledAt")
    return Number.isFinite(Date.parse(value))
      ? isolate(formatDateTime(value, locale))
      : "—";
  if (field === "finalCustomerAmount")
    return isolate(displayMoney(value, currency, locale));
  return isolate(value);
}
function sentenceKey(event: HistoryEvent): TranslationKey {
  // OD-230/OD-231: custody confirmations name their method.
  if (event.event === "CUSTODY_RECORDED" && event.source === "ADMIN_OVERRIDE")
    return "custody.history.override";
  if (event.event === "PHYSICAL_RECEIPT_CONFIRMED" && (event.source === "MANUAL" || event.source === "SCAN"))
    return "custody.history.driverConfirmed";
  if (event.event === "STATUS_CHANGED")
    return (
      (event.toStatus && statusSentences[event.toStatus]) ||
      "Status changed by {actor}."
    );
  if (event.event === "DRIVER_ASSIGNED")
    return event.oldWorkerName && event.oldWorkerName !== event.newWorkerName
      ? "Parcel reassigned from {previous} to {driver} by {actor}."
      : "Parcel assigned to {driver} by {actor}.";
  if (event.event === "CUSTODY_RECORDED")
    return "Custody recorded as {custody} by {actor}.";
  return eventSentences[event.event] ?? "Parcel updated by {actor}.";
}

export function describeHistory(
  event: HistoryEvent,
  locale: Locale,
  currency: string,
): HistoryLine {
  const sentence = translate(locale, sentenceKey(event), {
    actor: actorText(event.actor, locale),
    driver: isolate(event.newWorkerName ?? "—"),
    previous: isolate(event.oldWorkerName ?? "—"),
    custody: event.custody ? codeText(event.custody, locale) : "—",
  });
  const details: string[] = [];
  if (event.reason)
    details.push(
      translate(locale, "Reason: {reason}", {
        reason: codeText(event.reason, locale),
      }),
    );
  // OD-231: an override's note is its mandatory reason.
  if (event.note)
    details.push(
      event.source === "ADMIN_OVERRIDE"
        ? translate(locale, "Reason: {reason}", { reason: event.note })
        : translate(locale, "Note: {note}", { note: event.note }),
    );
  if (event.event === "CUSTODY_RECORDED" && event.source !== "ADMIN_OVERRIDE" && event.locationLabel)
    details.push(
      translate(locale, "Location: {location}", {
        location: translateMessage(locale, event.locationLabel),
      }),
    );
  const changes = event.changes.flatMap((change) => {
    const label = fields[change.field];
    return label
      ? [
          {
            label: translate(locale, label),
            from: changeValue(change.field, change.from, locale, currency),
            to: changeValue(change.field, change.to, locale, currency),
          },
        ]
      : [];
  });
  return {
    sentence,
    details,
    changes,
    status:
      event.toStatus && event.toStatus !== event.fromStatus
        ? event.toStatus
        : null,
  };
}
