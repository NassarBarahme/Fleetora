import type { Field } from "./operations-ui";
import { valueText } from "./operations-ui";
import type { Row } from "../operations-contract";

const text = (
  name: string,
  label: Field["label"],
  row?: Row | null,
  required = false,
): Field => ({ name, label, required, value: row?.[name] ?? "" });
/** OD-02: merchant terms always use the single company currency. */
export function merchantFields(row: Row | null | undefined, currency: string): Field[] {
  return [
    text("name", "Business name", row, true),
    text("contactName", "Contact person", row, true),
    { ...text("phone", "Phone", row, true), type: "tel" },
    { ...text("secondaryPhone", "Secondary phone", row), type: "tel" },
    { ...text("pickupAddress", "Pickup address", row, true), span: true },
    text("city", "City / region", row, true),
    {
      name: "currency",
      label: "Currency",
      required: true,
      value: currency,
      options: [{ value: currency, label: currency, literal: true }],
    },
    {
      ...text("deliveryFee", "Default delivery fee", row, true),
      type: "money",
      value: row?.deliveryFee ?? "0.00",
    },
    {
      name: "feePayer",
      label: "Fee payer",
      required: true,
      value: row?.feePayer ?? "MERCHANT",
      options: [
        { value: "MERCHANT", label: "Merchant pays" },
        { value: "CUSTOMER", label: "Customer pays" },
      ],
    },
    {
      ...text("returnFee", "Return fee", row, true),
      type: "money",
      value: row?.returnFee ?? "0.00",
    },
    {
      name: "returnFeePolicy",
      label: "Return fee policy",
      required: true,
      value: row?.returnFeePolicy ?? "ON_MERCHANT_HANDOFF",
      options: [
        { value: "NONE", label: "No return charge" },
        { value: "ON_MERCHANT_HANDOFF", label: "Charge on merchant handoff" },
      ],
    },
    {
      ...text("serviceFee", "Additional service fee", row, true),
      type: "money",
      value: row?.serviceFee ?? "0.00",
    },
    {
      ...text("latitude", "Pickup latitude", row),
      type: "number",
      min: -90,
      max: 90,
    },
    {
      ...text("longitude", "Pickup longitude", row),
      type: "number",
      min: -180,
      max: 180,
    },
    {
      ...text("paymentNotes", "Settlement notes", row),
      type: "textarea",
      span: true,
    },
    { ...text("notes", "Internal notes", row), type: "textarea", span: true },
    {
      name: "active",
      label: "Active merchant",
      type: "checkbox",
      value: row?.active ?? true,
    },
  ];
}
/**
 * Parcel create/edit fields shown on the full-page form. The OD-36 address
 * (town, pin, area/street, landmark) is rendered by ParcelAddressFields.
 */
export function parcelFields(
  row?: Row | null,
  merchantName?: string,
  merchantId?: string,
): Field[] {
  return [
    {
      name: "merchantId",
      label: "Merchants",
      lookup: "merchants",
      // OD-13: only ACTIVE merchants can receive parcels.
      lookupQuery: { activationStatus: "ACTIVE" },
      required: true,
      value: row?.merchantId ?? merchantId ?? "",
      lookupLabel: merchantName,
      span: true,
    },
    text("merchantReference", "Merchant reference", row),
    text("recipientName", "Recipient name", row, true),
    { ...text("recipientPhone", "Recipient phone", row, true), type: "tel" },
    { ...text("secondaryPhone", "Secondary phone", row), type: "tel" },
    {
      name: "finalCustomerAmount",
      label: "Final amount to collect",
      type: "money",
      required: true,
      value: row?.codAmount ?? "",
    },
    {
      name: "collectionMode",
      label: "Collection mode",
      required: true,
      value: row?.collectionMode ?? "COD",
      options: [
        { value: "COD", label: "Cash on delivery" },
        { value: "PREPAID", label: "Prepaid (nothing to collect)" },
      ],
    },
    {
      name: "zoneId",
      label: "Destination zone",
      type: "pricing",
      required: true,
      value: row?.deliveryZoneId ?? "",
      span: true,
    },
    { ...text("description", "Parcel description", row, true), span: true },
    {
      name: "pieces",
      label: "Pieces",
      type: "number",
      required: true,
      value: row?.pieces ?? 1,
      min: 1,
      max: 1000,
    },
    {
      ...text("weight", "Weight (kg)", row),
      type: "number",
      min: 0.001,
      max: 10000,
    },
    { ...text("declaredValue", "Declared value", row), type: "money" },
    {
      name: "priority",
      label: "Priority",
      required: true,
      value: row?.priority ?? "NORMAL",
      options: [
        { value: "NORMAL", label: "Normal" },
        { value: "HIGH", label: "High" },
        { value: "URGENT", label: "Urgent" },
      ],
    },
    {
      ...text("scheduledAt", "Scheduled delivery", row),
      type: "datetime-local",
      // OD-34: the picker shows the stored instant in Asia/Hebron wall time.
      value: valueText(row ?? { id: "" }, "scheduledAt"),
    },
    {
      ...text("customerNotes", "Customer notes", row),
      type: "textarea",
      span: true,
    },
    {
      ...text("instructions", "Delivery instructions", row),
      type: "textarea",
      span: true,
    },
    { ...text("notes", "Internal notes", row), type: "textarea", span: true },
  ];
}
export const returnReasonOptions: NonNullable<Field["options"]> = [
  { value: "CUSTOMER_REFUSED", label: "Customer refused" },
  { value: "UNREACHABLE", label: "Customer unreachable" },
  { value: "WRONG_ADDRESS", label: "Incorrect address" },
  { value: "CUSTOMER_CANCELLED", label: "Customer cancellation" },
  { value: "DAMAGED", label: "Damaged parcel" },
  { value: "ATTEMPTS_EXHAUSTED", label: "Attempts exhausted" },
  { value: "MERCHANT_REQUESTED", label: "Merchant requested return" },
  { value: "OTHER", label: "Other reason" },
];
export const methodOptions: NonNullable<Field["options"]> = [
  { value: "CASH", label: "Cash" },
  { value: "BANK_TRANSFER", label: "Bank transfer" },
  { value: "CARD", label: "Card" },
];
export function paymentFields(amount?: string, payout = false): Field[] {
  return [
    {
      name: "amount",
      label: "Amount",
      type: "money",
      required: true,
      value: amount ?? "",
    },
    {
      name: "method",
      label: "Payment method",
      required: true,
      value: "CASH",
      options: methodOptions,
    },
    {
      name: "reference",
      label: "Payment reference",
      required: payout,
      span: true,
    },
    ...(!payout
      ? [
          {
            name: "notes",
            label: "Note",
            type: "textarea",
            span: true,
          } satisfies Field,
        ]
      : []),
    ...(payout
      ? [
          {
            name: "paidAt",
            label: "Actual payment date",
            type: "datetime-local",
            required: true,
          } satisfies Field,
        ]
      : []),
  ];
}
const transitionLabels: Record<string, Field["label"]> = {
  RECEIVED_FROM_MERCHANT: "Received from merchant",
  AT_WAREHOUSE: "At warehouse",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  FAILED_DELIVERY: "Delivery failed",
  CANCELLED: "Cancelled",
};
/** Plain status change; targets come from the server (allowed transitions or row actions). */
export function statusChangeFields(transitions: string[]): Field[] {
  return [
    {
      name: "status",
      label: "Next status",
      required: true,
      options: transitions.map((value) => ({ value, label: transitionLabels[value] ?? "Not recorded" })),
    },
    { name: "warehouseId", label: "Receiving warehouse", type: "warehouse", required: true, span: true },
    { name: "note", label: "Note", type: "textarea", required: false, span: true },
  ];
}
export function assignmentFields(workerId?: string | null, workerName?: string): Field[] {
  return [
    {
      name: "workerId",
      label: "Drivers",
      lookup: "drivers",
      lookupQuery: { active: "true" },
      required: true,
      value: workerId ?? null,
      lookupLabel: workerName,
      span: true,
    },
    { name: "note", label: "Note", type: "textarea", span: true },
  ];
}
/** OD-156: when delivery needs the collection, an attempt here can only fail. */
export function attemptFields(deliveryRequiresCollection = false): Field[] {
  return [
    {
      name: "outcome",
      label: "Attempt outcome",
      required: true,
      options: [
        ...(deliveryRequiresCollection ? [] : [{ value: "DELIVERED", label: "Successful delivery" } as const]),
        { value: "FAILED", label: "Failed attempt" },
      ],
    },
    { name: "reason", label: "Reason" },
    { name: "note", label: "Note", type: "textarea", span: true },
  ];
}
/** Custody targets the backend accepts for this role. */
export function locationFields(custody: string, manageParcels: boolean): Field[] {
  return [
    {
      name: "custody",
      label: "Custody",
      required: true,
      value: custody === "MERCHANT" ? "COMPANY" : custody,
      options: [
        ...(manageParcels ? [{ value: "COMPANY", label: "Company custody" }] : []),
        { value: "WAREHOUSE", label: "Warehouse custody" },
        { value: "DRIVER", label: "Driver custody" },
      ],
    },
    {
      name: "locationSource",
      label: "Location source",
      required: true,
      value: "MANUAL_HANDOFF",
      options: [
        { value: "MANUAL_HANDOFF", label: "Manual handoff" },
        { value: "WAREHOUSE", label: "Warehouse" },
        { value: "HEADQUARTERS", label: "Company headquarters" },
      ],
    },
    { name: "locationLabel", label: "Location description", required: true, span: true },
    { name: "note", label: "Note", type: "textarea", span: true },
  ];
}
export function returnFields(): Field[] {
  return [
    { name: "reason", label: "Return reason", required: true, options: returnReasonOptions },
    { name: "note", label: "Note", type: "textarea", span: true },
  ];
}
/** OD-156: the amount comes from the server; only the method and a note are chosen. */
export function deliveryCollectionFields(): Field[] {
  return [
    { name: "method", label: "Payment method", required: true, value: "CASH", options: methodOptions },
    { name: "note", label: "Note", type: "textarea", span: true },
  ];
}
