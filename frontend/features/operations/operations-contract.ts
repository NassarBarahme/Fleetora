import { parseMerchantJourney, type MerchantJourney } from "@/features/merchants/merchant-journey";
import { readCustody, type CustodyInfo } from "@/features/custody/custody-model";
import { validMoneyInput } from "./money";
import type { AttentionCounts, DashboardActivity } from "./today-work";
import { PARCEL_LIST_STATUSES, bulkFailureReason, type BulkFailureReason } from "./parcels-list";
export type Scope = { userId: string; companyId: string };
export type Resource =
  | "lookups"
  | "config"
  | "merchants"
  | "parcels"
  | "returns"
  | "collections"
  | "settlements"
  | "dashboard"
  | "drivers"
  | "statement"
  | "events"
  | "adjustments"
  | "statusCounts"
  | "merchantCounts";
export type Operation = {
  resource: Resource;
  id?: string;
  action?:
    | "create"
    | "edit"
    | "transition"
    | "assignment"
    | "attempts"
    | "location"
    | "remittance"
    | "preview"
    | "finalize"
    | "cancel"
    | "payment"
    | "reversal"
    | "bulkAssignment"
    /** OD-231/OD-234: COMPANY_ADMIN custody override with a reason. */
    | "custody-override";
  query?: Record<string, string>;
  input?: Record<string, unknown>;
};
export type Failure =
  | "invalid"
  | "forbidden"
  | "changed"
  | "not-found"
  | "conflict"
  | "unavailable"
  | "uncertain"
  | "unauthenticated";
/** OD-156: 409 codes a staff COD delivery answers with; each has its own message. */
export const DELIVERY_CONFLICT_CODES = ["AMOUNT_MISMATCH", "COLLECTION_EXISTS", "IDEMPOTENCY_KEY_REUSED", "COD_REQUIRED"] as const;
export type DeliveryConflictCode = (typeof DELIVERY_CONFLICT_CODES)[number];
/** Reads the stable code of a backend 409 body; undefined for any other code. */
export function deliveryConflictCode(body: unknown): DeliveryConflictCode | undefined {
  const code = object(body) ? body.code : undefined;
  return DELIVERY_CONFLICT_CODES.find((known) => known === code);
}
export type Result =
  | {
      status: Failure;
      fieldErrors?: import("./parcel-validation").ParcelFieldErrors;
      /** OD-90/OD-98: set on a 409 refused company-wide (plan limit or read-only). */
      refusal?: import("@/lib/api/company-refusal").CompanyRefusal;
      /** OD-156: set on a 409 from a parcel delivery that needs the collection. */
      code?: DeliveryConflictCode;
    }
  | { status: "ready"; data: Data };
export type Scalar = string | number | boolean | null;
export type Row = { id: string; [field: string]: Scalar };
export type Page = {
  items: Row[];
  page: number;
  pageSize: number;
  hasNext: boolean;
  /** OD-26: filtered total, when the endpoint reports it. */
  total?: number;
};
/** OD-26: actions the server allows on a parcel list row; the endpoints still decide. */
export type ParcelRowActions = {
  transitions: string[];
  assign: boolean;
  startReturn: boolean;
  advanceReturn: boolean;
};
/** OD-43 merchant tabs (server-derived from active, activation and open owner invitation). */
export const MERCHANT_LIST_GROUPS = ["ACTIVE", "PENDING_ACTIVATION", "NO_INVITATION", "PAUSED"] as const;
export type MerchantListGroup = (typeof MERCHANT_LIST_GROUPS)[number];
export function isMerchantListGroup(value: unknown): value is MerchantListGroup {
  return typeof value === "string" && (MERCHANT_LIST_GROUPS as readonly string[]).includes(value);
}
/** UI-00: actions the server allows on a merchant list row; the endpoints still decide. */
export type MerchantRowActions = { edit: boolean; inviteOwner: boolean };
export type BulkAssignmentResult =
  | { id: string; ok: true }
  | { id: string; ok: false; reason: BulkFailureReason };
export type HistoryActor = { name: string; role: string };
export type HistoryChange = {
  field: string;
  from: string | null;
  to: string | null;
};
/** Presentation-safe parcel history item (FR-SH-06); never raw notes or IDs. */
export type HistoryEvent = {
  id: string;
  event: string;
  occurredAt: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  custody: string | null;
  locationLabel: string | null;
  actor: HistoryActor | null;
  oldWorkerName: string | null;
  newWorkerName: string | null;
  reason: string | null;
  note: string | null;
  /** OD-230/OD-231: MANUAL, SCAN or ADMIN_OVERRIDE on custody events; null otherwise. */
  source?: string | null;
  changes: HistoryChange[];
};
export type Data =
  | { kind: "lookups"; items: { id: string; label: string; detail: string }[]; selected: { id: string; label: string; detail: string } | null }
  | {
      kind: "config";
      capabilities: Record<string, boolean>;
      transitions: Record<string, string[]>;
      currencies: string[];
    }
  | { kind: "page"; data: Page; actions?: Record<string, ParcelRowActions>; merchantActions?: Record<string, MerchantRowActions> }
  | { kind: "merchantCounts"; total: number; counts: Record<MerchantListGroup, number> }
  | { kind: "statusCounts"; total: number; counts: Record<string, number>; legacy: number }
  | { kind: "bulkAssignment"; succeeded: number; failed: number; results: BulkAssignmentResult[] }
  | {
      kind: "history";
      data: Omit<Page, "items"> & { items: HistoryEvent[] };
    }
  | {
      kind: "merchant";
      merchant: Row;
      statistics: Record<string, number>;
      balances: Row[];
      /** OD-50: present only for a Company Admin; derived on the server. */
      journey: MerchantJourney | null;
    }
  | {
      kind: "parcel";
      parcel: Row;
      responsibleActor: HistoryActor | null;
      merchant: Row | null;
      worker: Row | null;
      collection: Row | null;
      returnRecord: Row | null;
      events: Row[];
      attempts: Row[];
      allowedTransitions: string[];
      /** OD-37: server action rules for this parcel and role. */
      actions: ParcelRowActions;
      /** OD-156: delivery needs the collection, recorded by a Company Admin. */
      deliveryRequiresCollection: boolean;
      /** OD-234: staff only; null when the switch is off and nothing was recorded. */
      custody: CustodyInfo | null;
    }
  | { kind: "settlement"; settlement: Row; lines: Row[]; payments: Row[] }
  | { kind: "preview"; preview: Row; lines: Row[] }
  | {
      kind: "dashboard";
      counts: Record<string, number>;
      money: Row[];
      recentActivity: DashboardActivity[];
      needsAttention: AttentionCounts;
      pipeline: Record<string, number>;
      legacyCount: number;
      attention: Row[];
      pendingReturns: Row[];
      statusDistribution: Record<string, number>;
    }
  | { kind: "saved"; id: string | null };

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function scalar(value: unknown): value is Scalar {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const merchantFields = [
  "id",
  "companyId",
  "name",
  "contactName",
  "phone",
  "secondaryPhone",
  "pickupAddress",
  "city",
  "pickupLocality",
  "pickupArea",
  "pickupLandmark",
  "listStatus",
  "latitude",
  "longitude",
  "notes",
  "active",
  "activationStatus",
  "legacyActivation",
  "agreementAcceptedAt",
  "currency",
  "deliveryFee",
  "feePayer",
  "returnFee",
  "serviceFee",
  "paymentNotes",
  "revision",
  "createdAt",
  "updatedAt",
];
const parcelFields = [
  "id",
  "companyId",
  "trackingNumber",
  "merchantId",
  "merchantReference",
  "recipientName",
  "recipientPhone",
  "secondaryPhone",
  "city",
  "destination",
  "destinationLocality",
  "destinationArea",
  "destinationLandmark",
  "latitude",
  "longitude",
  "instructions",
  "description",
  "pieces",
  "weight",
  "declaredValue",
  "codAmount",
  "deliveryFee",
  "returnFee",
  "serviceFee",
  "feePayer",
  "currency",
  "notes",
  "scheduledAt",
  "priority",
  "workerId",
  "status",
  "custody",
  "locationLabel",
  "locationSource",
  "locationUpdatedAt",
  "attemptCount",
  "deliveredAt",
  "returnedAt",
  "revision",
  "createdAt",
  "updatedAt",
];
merchantFields.push("returnFeePolicy");
merchantFields.push("planId", "pricingDiscount");
parcelFields.push(
  "returnFeePolicy",
  "expectedCustomerTotal",
  "collectionRequired",
  "customerNotes",
  "pricingMode", "collectionMode", "pickupMethod", "deliveryZoneId", "pricingPlanId",
  "merchantName", "driverName",
);
const eventFields = [
  "id",
  "companyId",
  "shipmentId",
  "event",
  "type",
  "occurredAt",
  "createdAt",
  "previousStatus",
  "newStatus",
  "fromStatus",
  "toStatus",
  "note",
  "reason",
  "custody",
  "locationLabel",
  "locationSource",
  "oldWorkerId",
  "newWorkerId",
  "oldWorkerName",
  "newWorkerName",
];
const financialFields = [
  "id",
  "companyId",
  "parcelId",
  "shipmentId",
  "merchantId",
  "workerId",
  "trackingNumber",
  "merchantName",
  "recipientName",
  "currency",
  "expectedAmount",
  "amount",
  "codAmount",
  "collectedAmount",
  "remittedAmount",
  "remitted",
  "remittedAt",
  "method",
  "reference",
  "notes",
  "note",
  "reason",
  "type",
  "kind",
  "status",
  "createdAt",
  "occurredAt",
  "collectedAt",
  "updatedAt",
  "paidAt",
  "initiatedAt",
  "warehouseAt",
  "merchantAt",
  "returnedToWarehouseAt",
  "returnedToMerchantAt",
  "custody",
  "locationLabel",
  "ageDays",
  "overdue",
  "revision",
  "netPayable",
  "grossCollected",
  "deliveryFees",
  "returnFees",
  "adjustments",
  "from",
  "to",
  "actorId",
  "approvedBy",
  "paidBy",
  "collectedBy",
  "confirmedBy",
  "balance",
  "eligible",
  "paid",
  "ledgerEntryId",
  "reversalOfId",
  "settlementId",
  "allocationId",
  "paymentAmount",
];
export function readRow(
  value: unknown,
  fields: readonly string[],
  requireId = true,
): Row | null {
  if (
    !object(value) ||
    (requireId && (typeof value.id !== "string" || !uuid.test(value.id)))
  )
    return null;
  const row: Row = { id: typeof value.id === "string" ? value.id : "" };
  for (const field of fields) {
    const item = value[field];
    if (item !== undefined) {
      if (!scalar(item)) return null;
      row[field] = item;
    }
  }
  return row;
}
export function parseMerchant(value: unknown, profileOnly = false): Row | null {
  const profileFields = [
    "id", "companyId", "name", "contactName", "phone", "secondaryPhone",
    "pickupAddress", "city", "pickupLocality", "pickupArea", "pickupLandmark", "listStatus",
    "latitude", "longitude", "active", "activationStatus",
    "revision", "createdAt", "updatedAt",
  ];
  const row = readRow(value, profileOnly ? profileFields : merchantFields);
  return row &&
    typeof row.name === "string" &&
    (profileOnly || (
      typeof row.currency === "string" &&
      ["ILS", "USD", "EUR", "JOD"].includes(row.currency) &&
      ["deliveryFee", "returnFee", "serviceFee"].every(
        (field) => typeof row[field] === "string" &&
          validMoneyInput(row[field], row.currency as string),
      )
    )) &&
    typeof row.revision === "number" &&
    typeof row.active === "boolean" &&
    // OD-13: PENDING until the owner accepts the invitation and agreement.
    (row.activationStatus === "PENDING" || row.activationStatus === "ACTIVE") &&
    (row.listStatus === undefined || isMerchantListGroup(row.listStatus))
    ? row
    : null;
}
export function parseParcel(value: unknown): Row | null {
  const row = readRow(value, parcelFields);
  return row &&
    typeof row.destination === "string" &&
    typeof row.status === "string" &&
    typeof row.revision === "number" &&
    (row.collectionRequired === undefined || typeof row.collectionRequired === "boolean") &&
    typeof row.currency === "string" &&
    ["ILS", "USD", "EUR", "JOD"].includes(row.currency) &&
    [
      "codAmount",
      "deliveryFee",
      "returnFee",
      "serviceFee",
      "expectedCustomerTotal",
    ].every(
      (field) =>
        typeof row[field] === "string" &&
        validMoneyInput(row[field], row.currency as string),
    )
    ? row
    : null;
}
function rows(
  value: unknown,
  parser: (item: unknown) => Row | null,
): Row[] | null {
  if (!Array.isArray(value) || value.length > 1000) return null;
  const result: Row[] = [];
  for (const item of value) {
    const row = parser(item);
    if (!row) return null;
    result.push(row);
  }
  return result;
}
function stringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every((item) => typeof item === "string")
  );
}
function numbers(value: unknown): Record<string, number> | null {
  if (!object(value)) return null;
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if (typeof count !== "number" || !Number.isFinite(count)) return null;
    result[key] = count;
  }
  return result;
}
financialFields.push(
  "goodsAmount",
  "recordedBy",
  "remittedBy",
  "remittanceMethod",
  "remittanceReference",
  "remittanceNotes",
  "initiatedBy",
  "originalId",
  "allocationSettlementId",
  "createdBy",
  "finalizedBy",
  "finalizedAt",
  "cancelledBy",
  "cancelledAt",
  "cancellationReason",
  "expectedCod",
  "collectedCod",
  "unremittedCash",
  "merchantPayables",
  "settledAmounts",
  "uncollectedCod",
  "previewHash",
);
const readFinancial = (value: unknown) => {
  const row = readRow(value, financialFields);
  if (!row || !object(value) || value.parcel === undefined) return row;
  const parcel = parseParcel(value.parcel);
  if (!parcel || parcel.companyId !== row.companyId) return null;
  for (const key of [
    "trackingNumber",
    "recipientName",
    "merchantId",
    "workerId",
    "custody",
    "locationLabel",
    "revision",
    "city",
  ])
    row[key] = parcel[key];
  return row;
};
const readEvent = (value: unknown) => readRow(value, eventFields);
const optionalText = (value: unknown): string | null | undefined =>
  value === null || value === undefined
    ? null
    : typeof value === "string"
      ? value
      : undefined;
/** undefined marks an invalid actor; null means a system-recorded event. */
function readActor(value: unknown): HistoryActor | null | undefined {
  if (value === null || value === undefined) return null;
  return object(value) &&
    typeof value.name === "string" &&
    typeof value.role === "string"
    ? { name: value.name, role: value.role }
    : undefined;
}
export function readHistoryEvent(value: unknown): HistoryEvent | null {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    typeof value.event !== "string" ||
    !Array.isArray(value.changes) ||
    value.changes.length > 50
  )
    return null;
  const text = [
    "occurredAt",
    "fromStatus",
    "toStatus",
    "custody",
    "locationLabel",
    "oldWorkerName",
    "newWorkerName",
    "reason",
    "note",
  ].map((field) => optionalText(value[field]));
  const actor = readActor(value.actor);
  const changes: HistoryChange[] = [];
  for (const change of value.changes) {
    const from = object(change) ? optionalText(change.from) : undefined,
      to = object(change) ? optionalText(change.to) : undefined;
    if (
      !object(change) ||
      typeof change.field !== "string" ||
      from === undefined ||
      to === undefined
    )
      return null;
    changes.push({ field: change.field, from, to });
  }
  const source = value.source === undefined ? null : optionalText(value.source);
  if (actor === undefined || source === undefined || text.some((item) => item === undefined))
    return null;
  const [
    occurredAt,
    fromStatus,
    toStatus,
    custody,
    locationLabel,
    oldWorkerName,
    newWorkerName,
    reason,
    note,
  ] = text as (string | null)[];
  return {
    id: value.id,
    event: value.event,
    occurredAt,
    fromStatus,
    toStatus,
    custody,
    locationLabel,
    actor,
    oldWorkerName,
    newWorkerName,
    reason,
    note,
    source,
    changes,
  };
}
function validPage(value: Record<string, unknown>, count: number) {
  return (
    typeof value.page === "number" &&
    typeof value.pageSize === "number" &&
    Number.isInteger(value.page) &&
    Number.isInteger(value.pageSize) &&
    value.page > 0 &&
    value.pageSize > 0 &&
    value.pageSize <= 100 &&
    count <= value.pageSize &&
    typeof value.hasNext === "boolean"
  );
}
function readRowActions(value: unknown): ParcelRowActions | null {
  return object(value) &&
    stringList(value.transitions) &&
    typeof value.assign === "boolean" &&
    typeof value.startReturn === "boolean" &&
    typeof value.advanceReturn === "boolean"
    ? {
        transitions: value.transitions,
        assign: value.assign,
        startReturn: value.startReturn,
        advanceReturn: value.advanceReturn,
      }
    : null;
}
const countValue = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
/** OD-43: all four tab counts, non-negative, and a total that is their sum. */
function parseMerchantCounts(value: Record<string, unknown>): Data | null {
  if (!countValue(value.total) || !object(value.counts)) return null;
  const counts = {} as Record<MerchantListGroup, number>;
  for (const group of MERCHANT_LIST_GROUPS) {
    const count = value.counts[group];
    if (!countValue(count)) return null;
    counts[group] = count;
  }
  return Object.values(counts).reduce((sum, count) => sum + count, 0) === value.total
    ? { kind: "merchantCounts", total: value.total, counts }
    : null;
}
function readMerchantActions(value: unknown): MerchantRowActions | null {
  return object(value) && typeof value.edit === "boolean" && typeof value.inviteOwner === "boolean"
    ? { edit: value.edit, inviteOwner: value.inviteOwner }
    : null;
}
function parseStatusCounts(value: Record<string, unknown>): Data | null {
  if (!countValue(value.total) || !Array.isArray(value.statuses) || !Array.isArray(value.legacy))
    return null;
  const counts: Record<string, number> = {};
  for (const item of value.statuses) {
    if (!object(item) || typeof item.status !== "string" || !countValue(item.count)) return null;
    counts[item.status] = item.count;
  }
  let legacy = 0;
  for (const item of value.legacy) {
    if (!object(item) || typeof item.status !== "string" || !countValue(item.count)) return null;
    legacy += item.count;
  }
  return PARCEL_LIST_STATUSES.every((status) => status in counts)
    ? { kind: "statusCounts", total: value.total, counts, legacy }
    : null;
}
/** BR-107: exactly one result per requested parcel; counts must match the results. */
function parseBulkAssignment(operation: Operation, value: Record<string, unknown>): Data | null {
  const items = operation.input?.items;
  if (!Array.isArray(items) || !Array.isArray(value.results) || value.results.length !== items.length)
    return null;
  const requested = new Set(items.map((item) => (object(item) ? item.id : null)));
  const results: BulkAssignmentResult[] = [];
  for (const item of value.results) {
    if (!object(item) || typeof item.id !== "string" || !requested.has(item.id)) return null;
    requested.delete(item.id);
    if (item.ok === true) results.push({ id: item.id, ok: true });
    else if (
      item.ok === false &&
      object(item.error) &&
      typeof item.error.statusCode === "number" &&
      typeof item.error.message === "string"
    )
      results.push({
        id: item.id,
        ok: false,
        reason: bulkFailureReason({ statusCode: item.error.statusCode, message: item.error.message }),
      });
    else return null;
  }
  const succeeded = results.filter((result) => result.ok).length;
  return value.succeeded === succeeded && value.failed === results.length - succeeded
    ? { kind: "bulkAssignment", succeeded, failed: results.length - succeeded, results }
    : null;
}
export function parseData(
  operation: Operation,
  value: unknown,
  companyId: string,
  merchantProfileOnly = false,
): Data | null {
  if (!object(value) || value.companyId !== companyId) return null;
  if (operation.resource === "lookups") {
    const item = (v: unknown): v is { id: string; label: string; detail: string } => object(v) && typeof v.id === "string" && typeof v.label === "string" && typeof v.detail === "string" && (v.companyId === undefined || v.companyId === companyId);
    if (!Array.isArray(value.items) || value.items.length > 20 || !value.items.every(item) || (value.selected !== null && !item(value.selected))) return null;
    return { kind: "lookups", items: value.items.map(v => ({ id: v.id, label: v.label, detail: v.detail })), selected: value.selected === null ? null : { id: value.selected.id, label: value.selected.label, detail: value.selected.detail } };
  }
  const hasForeignOwner = (item: unknown) =>
    object(item) &&
    item.companyId !== undefined &&
    item.companyId !== companyId;
  if (
    [
      value.merchant,
      value.parcel,
      value.collection,
      value.returnRecord,
      value.settlement,
      value.entry,
    ].some(hasForeignOwner) ||
    (Array.isArray(value.items) && value.items.some(hasForeignOwner))
  )
    return null;
  if (operation.resource === "config") {
    if (
      !object(value.capabilities) ||
      !object(value.transitions) ||
      !stringList(value.currencies)
    )
      return null;
    const capabilities: Record<string, boolean> = {},
      transitions: Record<string, string[]> = {};
    for (const [key, allowed] of Object.entries(value.capabilities)) {
      if (typeof allowed !== "boolean") return null;
      capabilities[key] = allowed;
    }
    for (const [key, states] of Object.entries(value.transitions)) {
      if (!stringList(states)) return null;
      transitions[key] = states;
    }
    return {
      kind: "config",
      capabilities,
      transitions,
      currencies: value.currencies,
    };
  }
  if (operation.resource === "dashboard") {
    const attentionCounts = value.needsAttention;
    if (
      !object(attentionCounts) ||
      !["failedDeliveries", "unassigned", "pendingReturns"].every(key => countValue(attentionCounts[key])) ||
      !(attentionCounts.pendingPickups === null || countValue(attentionCounts.pendingPickups)) ||
      !countValue(value.legacyCount) || !Array.isArray(value.pipeline)
    ) return null;
    const pipeline: Record<string, number> = {};
    for (const item of value.pipeline) {
      if (!object(item) || typeof item.status !== "string" || !countValue(item.count) || item.status in pipeline) return null;
      pipeline[item.status] = item.count;
    }
    if (!Array.isArray(value.recentActivity) || value.recentActivity.length > 20) return null;
    const recentActivity: DashboardActivity[] = [];
    for (const item of value.recentActivity) {
      const event = readHistoryEvent(item);
      if (
        !event || !object(item) || typeof item.shipmentId !== "string" || !uuid.test(item.shipmentId) ||
        !event.occurredAt || !Number.isFinite(Date.parse(event.occurredAt)) ||
        optionalText(item.trackingNumber) === undefined || optionalText(item.merchantName) === undefined ||
        typeof item.important !== "boolean"
      ) return null;
      recentActivity.push({
        ...event,
        shipmentId: item.shipmentId,
        trackingNumber: optionalText(item.trackingNumber) ?? null,
        merchantName: optionalText(item.merchantName) ?? null,
        important: item.important,
      });
    }
    const counts = numbers(value.counts);
    const statusDistribution: Record<string, number> = {};
    if (!Array.isArray(value.statusDistribution)) return null;
    for (const item of value.statusDistribution) {
      if (
        !object(item) ||
        typeof item.status !== "string" ||
        typeof item.count !== "number" ||
        !Number.isInteger(item.count)
      )
        return null;
      statusDistribution[item.status] = item.count;
    }
    const money = rows(value.money, (item) =>
      readRow(item, financialFields, false),
    );
    const attention = rows(value.attention, parseParcel),
      pendingReturns = rows(value.pendingReturns, readFinancial);
    return counts &&
      statusDistribution &&
      money &&
      recentActivity &&
      attention &&
      pendingReturns
      ? {
          kind: "dashboard",
          needsAttention: {
            failedDeliveries: Number(attentionCounts.failedDeliveries),
            unassigned: Number(attentionCounts.unassigned),
            pendingReturns: Number(attentionCounts.pendingReturns),
            pendingPickups: attentionCounts.pendingPickups === null ? null : Number(attentionCounts.pendingPickups),
          },
          pipeline,
          legacyCount: value.legacyCount,
          counts,
          statusDistribution,
          money,
          recentActivity,
          attention,
          pendingReturns,
        }
      : null;
  }
  if (operation.resource === "statusCounts") return parseStatusCounts(value);
  if (operation.resource === "merchantCounts") return parseMerchantCounts(value);
  if (operation.resource === "parcels" && operation.action === "bulkAssignment")
    return parseBulkAssignment(operation, value);
  if (operation.action && operation.action !== "preview") {
    const keys: Partial<Record<Resource, string>> = {
      merchants: "merchant",
      parcels: "parcel",
      returns: "parcel",
      collections: "collection",
      settlements: "settlement",
      adjustments: "entry",
    };
    const entity = value[keys[operation.resource] ?? ""];
    const sameId =
      operation.id &&
      operation.resource !== "returns" &&
      !(
        operation.resource === "adjustments" && operation.action === "reversal"
      );
    return object(entity) &&
      typeof entity.id === "string" &&
      uuid.test(entity.id) &&
      (!sameId || entity.id === operation.id)
      ? { kind: "saved", id: entity.id }
      : null;
  }
  if (operation.resource === "events") {
    if (!operation.id || !Array.isArray(value.items) || value.items.length > 100)
      return null;
    const items: HistoryEvent[] = [];
    for (const item of value.items) {
      const event = readHistoryEvent(item);
      if (!event) return null;
      items.push(event);
    }
    return validPage(value, items.length) &&
      typeof value.page === "number" &&
      typeof value.pageSize === "number" &&
      typeof value.hasNext === "boolean"
      ? {
          kind: "history",
          data: {
            items,
            page: value.page,
            pageSize: value.pageSize,
            hasNext: value.hasNext,
          },
        }
      : null;
  }
  if (
    Array.isArray(value.items) &&
    (!operation.id || operation.resource === "statement")
  ) {
    const parser =
      operation.resource === "merchants"
        ? (item: unknown) => parseMerchant(item, merchantProfileOnly)
        : operation.resource === "parcels"
          ? parseParcel
          : operation.resource === "drivers"
              ? (item: unknown) =>
                  readRow(item, ["id", "fullName", "name", "status"])
              : readFinancial;
    const items = rows(value.items, parser);
    if (value.total !== undefined && !countValue(value.total)) return null;
    const actions: Record<string, ParcelRowActions> = {};
    if (operation.resource === "parcels")
      for (const item of value.items) {
        if (!object(item) || item.actions === undefined) continue;
        const allowed = readRowActions(item.actions);
        if (!allowed || typeof item.id !== "string") return null;
        actions[item.id] = allowed;
      }
    // UI-00: every merchant row carries the server's row actions; none are inferred here.
    const merchantActions: Record<string, MerchantRowActions> = {};
    if (operation.resource === "merchants")
      for (const item of value.items) {
        const allowed = object(item) ? readMerchantActions(item.actions) : null;
        if (!allowed || !object(item) || typeof item.id !== "string") return null;
        merchantActions[item.id] = allowed;
      }
    return items &&
      validPage(value, items.length) &&
      typeof value.page === "number" &&
      typeof value.pageSize === "number" &&
      typeof value.hasNext === "boolean"
      ? {
          kind: "page",
          data: {
            items,
            page: value.page,
            pageSize: value.pageSize,
            hasNext: value.hasNext,
            ...(countValue(value.total) ? { total: value.total } : {}),
          },
          ...(Object.keys(actions).length ? { actions } : {}),
          ...(operation.resource === "merchants" ? { merchantActions } : {}),
        }
      : null;
  }
  if (operation.action === "preview" && object(value.preview)) {
    const preview = readRow(value.preview, financialFields, false),
      lines = rows(value.preview.lines, readFinancial);
    return preview && lines ? { kind: "preview", preview, lines } : null;
  }
  if (operation.resource === "merchants") {
    const merchant = parseMerchant(value.merchant, merchantProfileOnly),
      statistics = numbers(value.statistics),
      balances = rows(value.balances, (item) =>
        readRow(item, financialFields, false),
      );
      const journey = parseMerchantJourney(value.journey);
    return merchant && merchant.id === operation.id && statistics && balances && journey !== "invalid"
      ? { kind: "merchant", merchant, statistics, balances, journey }
      : null;
  }
  if (operation.resource === "parcels") {
    const parcel = parseParcel(value.parcel),
      merchant = value.merchant === null ? null : parseMerchant(value.merchant, merchantProfileOnly),
      worker =
        value.worker === null
          ? null
          : readRow(value.worker, ["id", "fullName", "phone", "status"]);
    const responsibleActor = readActor(value.responsibleActor);
    const events = rows(value.events, readEvent),
      attempts = rows(value.attempts, (item) =>
        readRow(item, [...eventFields, "outcome", "attemptedAt", "workerId"]),
      );
    const collection =
        value.collection === null ? null : readFinancial(value.collection),
      returnRecord =
        value.returnRecord === null ? null : readFinancial(value.returnRecord);
    const actions = readRowActions(value.actions);
    const custody = readCustody(value.custody);
    return parcel &&
      actions &&
      custody !== "invalid" &&
      parcel.id === operation.id &&
      events &&
      attempts &&
      responsibleActor !== undefined &&
      stringList(value.allowedTransitions)
      ? {
          kind: "parcel",
          parcel,
          responsibleActor,
          merchant,
          worker,
          collection,
          returnRecord,
          events,
          attempts,
          allowedTransitions: value.allowedTransitions,
          actions,
          deliveryRequiresCollection: value.deliveryRequiresCollection === true,
          custody,
        }
      : null;
  }
  if (operation.resource === "settlements" && object(value.settlement)) {
    const settlement = readFinancial(value.settlement),
      lines = rows(value.settlement.lines, readFinancial),
      payments = rows(value.settlement.payments, readFinancial);
    return settlement && settlement.id === operation.id && lines && payments
      ? { kind: "settlement", settlement, lines, payments }
      : null;
  }
  return null;
}

const merchantWrites = [
  "name",
  "contactName",
  "phone",
  "secondaryPhone",
  "pickupAddress",
  "city",
  "pickupLocality",
  "pickupArea",
  "pickupLandmark",
  "latitude",
  "longitude",
  "notes",
  "active",
  "currency",
  "deliveryFee",
  "feePayer",
  "returnFee",
  "serviceFee",
  "paymentNotes",
  "revision",
];
merchantWrites.push("returnFeePolicy");
const parcelWrites = [
  "merchantId",
  "merchantReference",
  "recipientName",
  "recipientPhone",
  "secondaryPhone",
  "zoneId",
  "finalCustomerAmount",
  "pricingVersion",
  "collectionMode",
  "destination",
  "destinationLocality",
  "destinationArea",
  "destinationLandmark",
  "latitude",
  "longitude",
  "instructions",
  "description",
  "pieces",
  "weight",
  "declaredValue",
  "notes",
  "scheduledAt",
  "priority",
  "revision",
];
parcelWrites.push("customerNotes");
export function writeFields(operation: Operation): Record<string, unknown> {
  const key = `${operation.resource}:${operation.action}`;
  const specific: Record<string, string[]> = {
    // OD-156: a COD delivery carries the collection and its idempotency key.
    "parcels:transition": ["revision", "status", "note", "warehouseId", "amount", "currency", "method", "idempotencyKey"],
    "parcels:assignment": ["revision", "workerId", "note"],
    "parcels:bulkAssignment": ["workerId", "items", "note"],
    "parcels:attempts": ["revision", "outcome", "reason", "note"],
    "parcels:custody-override": ["revision", "reason"],
    "parcels:location": [
      "revision",
      "custody",
      "locationLabel",
      "locationSource",
      "note",
    ],
    "returns:create": ["parcelId", "revision", "reason", "note"],
    "returns:transition": ["revision", "status", "note"],
    "collections:create": [
      "parcelId",
      "amount",
      "method",
      "reference",
      "notes",
      "idempotencyKey",
    ],
    "collections:remittance": [
      "amount",
      "method",
      "reference",
      "notes",
      "idempotencyKey",
    ],
    "adjustments:create": [
      "merchantId",
      "currency",
      "amount",
      "reason",
      "idempotencyKey",
    ],
    "adjustments:reversal": ["reason", "idempotencyKey"],
    "settlements:preview": ["merchantId", "currency", "from", "to"],
    "settlements:create": [
      "merchantId",
      "currency",
      "from",
      "to",
      "expectedPreviewHash",
      "idempotencyKey",
    ],
    "settlements:finalize": ["revision", "idempotencyKey"],
    "settlements:cancel": ["revision", "reason", "idempotencyKey"],
    "settlements:payment": [
      "revision",
      "amount",
      "method",
      "reference",
      "paidAt",
      "idempotencyKey",
    ],
  };
  const fields =
    specific[key] ??
    (operation.resource === "merchants"
      ? merchantWrites
      : operation.resource === "parcels"
        ? parcelWrites
        : []);
  const input: Record<string, unknown> = {};
  for (const field of fields)
    if (operation.input?.[field] !== undefined)
      input[field] = operation.input[field];
  return input;
}
export function operationEndpoint(operation: Operation): string | null {
  if (operation.id !== undefined && !uuid.test(operation.id)) return null;
  const resource = operation.resource;
  if (
    ["lookups", "config", "drivers", "dashboard", "events", "statement", "statusCounts", "merchantCounts"].includes(
      resource,
    ) &&
    operation.action
  )
    return null;
  const base: Record<Resource, string> = {
    lookups: "operation-lookups",
    config: "parcels/config",
    merchants: "merchants/business",
    parcels: "parcels",
    returns: "returns",
    collections: "collections",
    settlements: "settlements",
    dashboard: "parcel-operations/dashboard",
    drivers: "parcels/drivers",
    statement: `merchants/business/${operation.id}/statement`,
    events: `parcels/${operation.id}/events`,
    adjustments: "financial/adjustments",
    statusCounts: "parcels/status-counts",
    merchantCounts: "merchants/business/counts",
  };
  const actions: Partial<Record<Resource, readonly string[]>> = {
    merchants: ["create", "edit"],
    parcels: [
      "bulkAssignment",
      "create",
      "edit",
      "transition",
      "assignment",
      "attempts",
      "location",
      "custody-override",
    ],
    returns: ["create", "transition"],
    collections: ["create", "remittance"],
    settlements: ["create", "preview", "finalize", "cancel", "payment"],
    adjustments: ["create", "reversal"],
  };
  if (
    !(resource in base) ||
    (operation.action && !actions[resource]?.includes(operation.action))
  )
    return null;
  if (operation.action === "bulkAssignment")
    return operation.id ? null : "parcels/bulk-assignment";
  if (["statement", "events"].includes(resource))
    return operation.id ? base[resource] : null;
  if (["create", "preview"].includes(operation.action ?? ""))
    return operation.id
      ? null
      : `${base[resource]}${operation.action === "preview" ? "/preview" : ""}`;
  if (operation.action && !operation.id) return null;
  return `${base[resource]}${operation.id ? `/${operation.id}` : ""}${operation.action && operation.action !== "edit" ? `/${operation.action}` : ""}`;
}
