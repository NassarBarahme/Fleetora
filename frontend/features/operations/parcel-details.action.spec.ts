import { expect, test } from "@playwright/test";
import { DELIVERY_CONFLICT_MESSAGES, parcelMenuActions, parcelPrimaryAction, parcelProgress, type ParcelAction, type ParcelActionContext } from "./parcel-actions";
import { attemptFields } from "./components/operation-forms";
import { DELIVERY_CONFLICT_CODES, parseData } from "./operations-contract";
import { operationsArabic } from "./operations-copy";
import { mapsHref, telHref, whatsappHref } from "./parcel-contact";
import { parcelFormInput } from "./parcel-form-input";
import { parseParcel, writeFields } from "./operations-contract";

const admin = { manageParcels: true, warehouseOperations: true, manageReturns: true, advanceReturns: true };
const warehouse = { manageParcels: false, warehouseOperations: true, manageReturns: false, advanceReturns: true };
const accountant = { manageParcels: false, warehouseOperations: false, manageReturns: false, advanceReturns: false, collect: true };
// Mirrors the backend: WAREHOUSE receives only RECEIVED_FROM_MERCHANT / AT_WAREHOUSE.
const allowed: Record<string, string[]> = {
  CREATED: ["RECEIVED_FROM_MERCHANT", "CANCELLED"],
  RECEIVED_FROM_MERCHANT: ["AT_WAREHOUSE", "ASSIGNED", "RETURN_IN_PROGRESS"],
  AT_WAREHOUSE: ["ASSIGNED", "RETURN_IN_PROGRESS"],
  ASSIGNED: ["OUT_FOR_DELIVERY", "AT_WAREHOUSE", "RETURN_IN_PROGRESS"],
  OUT_FOR_DELIVERY: ["DELIVERED", "FAILED_DELIVERY", "RETURN_IN_PROGRESS"],
  FAILED_DELIVERY: ["OUT_FOR_DELIVERY", "AT_WAREHOUSE", "RETURN_IN_PROGRESS"],
  RETURN_IN_PROGRESS: ["RETURNED_TO_WAREHOUSE"],
  RETURNED_TO_WAREHOUSE: ["RETURNED_TO_MERCHANT"],
  DELIVERED: [],
  RETURNED_TO_MERCHANT: [],
  CANCELLED: [],
  ON_HOLD: ["AT_WAREHOUSE"],
};
const receiving = ["RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE"];
// Mirrors backend rowActions (parcel-stages.ts), which the details response now carries.
const dedicated = ["ASSIGNED", "RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE", "RETURNED_TO_MERCHANT"];
const driverTargets = ["OUT_FOR_DELIVERY", "DELIVERED", "FAILED_DELIVERY"];
const assignable = ["RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE", "ASSIGNED", "FAILED_DELIVERY"];
function context(status: string, permissions: Record<string, boolean>, extra: { custody?: string; workerId?: string | null; editable?: boolean } = {}): ParcelActionContext {
  const custody = extra.custody ?? "WAREHOUSE", workerId = extra.workerId === undefined ? "driver-1" : extra.workerId;
  const targets = allowed[status] ?? [];
  return {
    status,
    permissions,
    editable: extra.editable ?? false,
    actions: {
      transitions: targets.filter((target) => !dedicated.includes(target) && (receiving.includes(target) ? permissions.warehouseOperations : permissions.manageParcels) && (!driverTargets.includes(target) || workerId !== null)),
      assign: permissions.manageParcels && assignable.includes(status) && custody !== "DRIVER",
      startReturn: permissions.manageReturns && targets.includes("RETURN_IN_PROGRESS"),
      advanceReturn: permissions.advanceReturns && ["RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE"].includes(status),
    },
  };
}

const statusesOf = (items: ParcelAction[]) => items.flatMap((item) => (item.kind === "statusChange" ? item.statuses : []));

test("OD-37 primary action follows the approved status table for Admin/Operations", () => {
  const expected: Record<string, string | null> = {
    CREATED: "Receive from merchant",
    RECEIVED_FROM_MERCHANT: "Move to warehouse",
    AT_WAREHOUSE: "Assign driver",
    ASSIGNED: "Out for delivery",
    OUT_FOR_DELIVERY: "Record attempt",
    FAILED_DELIVERY: "Out for delivery again",
    RETURN_IN_PROGRESS: "Confirm warehouse receipt",
    RETURNED_TO_WAREHOUSE: "Confirm merchant handoff",
    DELIVERED: null,
    RETURNED_TO_MERCHANT: null,
    CANCELLED: null,
    ON_HOLD: null,
  };
  for (const [status, label] of Object.entries(expected))
    expect(parcelPrimaryAction(context(status, admin))?.label ?? null, status).toBe(label);
  expect(parcelPrimaryAction(context("CREATED", admin))).toMatchObject({ kind: "transition", status: "RECEIVED_FROM_MERCHANT" });
  expect(parcelPrimaryAction(context("RECEIVED_FROM_MERCHANT", admin))).toMatchObject({ kind: "transition", status: "AT_WAREHOUSE" });
  expect(parcelPrimaryAction(context("AT_WAREHOUSE", admin))).toMatchObject({ kind: "assign" });
  expect(parcelPrimaryAction(context("RETURN_IN_PROGRESS", admin))).toMatchObject({ kind: "advanceReturn", status: "RETURNED_TO_WAREHOUSE" });
});

test("OD-37 roles without a forward step get no primary; the server list is never widened", () => {
  expect(parcelPrimaryAction(context("CREATED", warehouse))?.label).toBe("Receive from merchant");
  expect(parcelPrimaryAction(context("RECEIVED_FROM_MERCHANT", warehouse))?.label).toBe("Move to warehouse");
  for (const status of ["AT_WAREHOUSE", "ASSIGNED", "OUT_FOR_DELIVERY", "FAILED_DELIVERY"])
    expect(parcelPrimaryAction(context(status, warehouse)), status).toBeNull();
  expect(parcelPrimaryAction(context("RETURN_IN_PROGRESS", warehouse))?.label).toBe("Confirm warehouse receipt");
  for (const status of Object.keys(allowed)) expect(parcelPrimaryAction(context(status, accountant)), status).toBeNull();
  // A forward target the server did not allow is never offered.
  const assigned = context("ASSIGNED", admin);
  expect(parcelPrimaryAction({ ...assigned, actions: { ...assigned.actions, transitions: ["AT_WAREHOUSE"] } })).toBeNull();
  // A driver still holding a failed parcel must be handed back before reassignment, not assigned.
  expect(parcelPrimaryAction(context("AT_WAREHOUSE", admin, { custody: "DRIVER" }))).toBeNull();
});

test("OD-37 menu holds every other allowed action and never repeats the primary", () => {
  const created = parcelMenuActions(context("CREATED", admin, { editable: true }));
  expect(created.map((item) => item.label)).toEqual(["Edit parcel", "Change status", "Record custody / location"]);
  expect(statusesOf(created)).toEqual(["CANCELLED"]);
  const received = parcelMenuActions(context("RECEIVED_FROM_MERCHANT", admin));
  // OD-37: Assign stays in the menu while Move to warehouse is primary.
  expect(received.map((item) => item.label)).toEqual(["Assign parcel", "Record custody / location", "Initiate return"]);
  const assigned = parcelMenuActions(context("ASSIGNED", admin));
  expect(statusesOf(assigned)).toEqual(["AT_WAREHOUSE"]);
  expect(assigned.map((item) => item.label)).toContain("Assign parcel");
  const outForDelivery = parcelMenuActions(context("OUT_FOR_DELIVERY", admin));
  expect(statusesOf(outForDelivery)).toEqual(["DELIVERED", "FAILED_DELIVERY"]);
  expect(outForDelivery.map((item) => item.label)).not.toContain("Record attempt");
  expect(parcelMenuActions(context("DELIVERED", admin))).toEqual([]);
  expect(parcelMenuActions(context("AT_WAREHOUSE", accountant))).toEqual([]);
  expect(parcelMenuActions(context("RETURNED_TO_WAREHOUSE", warehouse)).map((item) => item.label)).toEqual(["Record custody / location"]);
});

test("OD-35 progress stepper marks done, current and upcoming stages without inventing states", () => {
  const states = (status: string) => parcelProgress(status)?.map((step) => `${step.label}:${step.state}`);
  expect(states("CREATED")).toEqual(["Intake:current", "Delivery:upcoming", "Closed:upcoming"]);
  expect(states("OUT_FOR_DELIVERY")).toEqual(["Intake:done", "Delivery:current", "Closed:upcoming"]);
  expect(states("DELIVERED")).toEqual(["Intake:done", "Delivery:done", "Closed:current"]);
  expect(states("RETURN_IN_PROGRESS")).toEqual(["Intake:done", "Returns:current", "Closed:upcoming"]);
  expect(states("RETURNED_TO_MERCHANT")).toEqual(["Intake:done", "Returns:done", "Closed:current"]);
  expect(states("CANCELLED")).toEqual(["Intake:done", "Closed:current"]);
  expect(parcelProgress("ON_HOLD")).toBeNull();
});

test("recipient contact and map links use normalized numbers and coordinates only", () => {
  expect(telHref("+970591234567")).toBe("tel:+970591234567");
  expect(whatsappHref("+970591234567")).toBe("https://wa.me/970591234567");
  expect(whatsappHref("+972521234567")).toBe("https://wa.me/972521234567");
  expect(telHref("")).toBeNull();
  expect(whatsappHref("not a phone")).toBeNull();
  expect(mapsHref(31.9038, 35.2034)).toBe("https://www.google.com/maps/search/?api=1&query=31.9038%2C35.2034");
  expect(mapsHref(null, 35)).toBeNull();
});

test("OD-36 parcel form input sends address parts, normalized phones and Hebron schedule", () => {
  const form = new Map<string, string>([
    ["merchantId", " m-1 "],
    ["recipientName", " Recipient "],
    ["recipientPhone", "059 123 4567"],
    ["secondaryPhone", ""],
    ["zoneId", "z-1"],
    ["pricingVersion", "d".repeat(64)],
    ["destinationLocality", "رام الله"],
    ["destinationArea", " الماصيون "],
    ["destinationLandmark", ""],
    ["latitude", "31.9038"],
    ["longitude", "35.2034"],
    ["pieces", "2"],
    ["weight", ""],
    ["finalCustomerAmount", "150.00"],
    ["collectionMode", "COD"],
    ["scheduledAt", "2026-11-30T08:00:00.000Z"],
  ]);
  const { input, errors } = parcelFormInput((name) => form.get(name) ?? null);
  expect(errors).toEqual({});
  expect(input).toMatchObject({
    merchantId: "m-1",
    recipientName: "Recipient",
    recipientPhone: "+970591234567",
    secondaryPhone: null,
    destinationLocality: "رام الله",
    destinationArea: "الماصيون",
    destinationLandmark: null,
    latitude: 31.9038,
    longitude: 35.2034,
    pieces: 2,
    weight: null,
    pricingVersion: "d".repeat(64),
    scheduledAt: "2026-11-30T08:00:00.000Z",
  });
  expect(input).not.toHaveProperty("destination");
  expect(writeFields({ resource: "parcels", action: "create", input })).toMatchObject({
    destinationLocality: "رام الله",
    destinationArea: "الماصيون",
    destinationLandmark: null,
  });
  form.set("recipientPhone", "+000000009");
  form.set("secondaryPhone", "0521234567");
  const invalid = parcelFormInput((name) => form.get(name) ?? null);
  expect(invalid.errors).toEqual({ recipientPhone: "phone" });
  expect(invalid.input.secondaryPhone).toBe("+972521234567");
});

test("OD-36 parcel details keep structured address parts from the server", () => {
  const parcel = parseParcel({
    id: "10000000-0000-4000-8000-000000000011",
    destination: "Area, Ramallah",
    destinationLocality: "Ramallah",
    destinationArea: "Area",
    destinationLandmark: null,
    status: "CREATED",
    revision: 1,
    currency: "ILS",
    codAmount: "0.00",
    deliveryFee: "0.00",
    returnFee: "0.00",
    serviceFee: "0.00",
    expectedCustomerTotal: "0.00",
  });
  expect(parcel).toMatchObject({ destinationLocality: "Ramallah", destinationArea: "Area", destinationLandmark: null });
});

/** OD-156: the server drops DELIVERED from non-admin actions when delivery needs the collection. */
function collectionContext(permissions: Record<string, boolean>, adminRole: boolean): ParcelActionContext {
  const base = context("OUT_FOR_DELIVERY", permissions);
  return {
    ...base,
    deliveryRequiresCollection: true,
    actions: { ...base.actions, transitions: base.actions.transitions.filter((target) => adminRole || target !== "DELIVERED") },
  };
}

test("OD-156 Company Admin confirms a COD delivery only through the collection dialog", () => {
  const admin156 = collectionContext(admin, true);
  expect(parcelPrimaryAction(admin156)).toEqual({ kind: "deliverWithCollection", label: "Confirm delivery and record collection" });
  const menu = parcelMenuActions(admin156);
  // No plain DELIVERED status change and the attempt dialog stays reachable for a failed attempt.
  expect(statusesOf(menu)).toEqual(["FAILED_DELIVERY"]);
  expect(menu.map((item) => item.label)).toContain("Record attempt");
  expect(menu.map((item) => item.kind)).not.toContain("deliverWithCollection");
});

test("OD-156 Operations is never offered delivery of a parcel that needs the collection", () => {
  const operations156 = collectionContext(admin, false);
  expect(parcelPrimaryAction(operations156)).toEqual({ kind: "attempt", label: "Record attempt" });
  const all = [parcelPrimaryAction(operations156), ...parcelMenuActions(operations156)];
  expect(all.map((item) => item?.kind)).not.toContain("deliverWithCollection");
  expect(statusesOf(parcelMenuActions(operations156))).toEqual(["FAILED_DELIVERY"]);
  // The server is never widened: without DELIVERED in its actions the admin gets no dialog either.
  expect(parcelPrimaryAction({ ...collectionContext(admin, true), actions: operations156.actions })?.kind).toBe("attempt");
});

test("OD-156 flag off or nothing to collect keeps today's delivery actions", () => {
  const plain = context("OUT_FOR_DELIVERY", admin);
  expect(parcelPrimaryAction({ ...plain, deliveryRequiresCollection: false })).toEqual(parcelPrimaryAction(plain));
  expect(statusesOf(parcelMenuActions({ ...plain, deliveryRequiresCollection: false }))).toEqual(["DELIVERED", "FAILED_DELIVERY"]);
  expect(attemptFields().find((field) => field.name === "outcome")?.options?.map((option) => option.value)).toEqual(["DELIVERED", "FAILED"]);
  expect(attemptFields(true).find((field) => field.name === "outcome")?.options?.map((option) => option.value)).toEqual(["FAILED"]);
});

test("OD-156 parcel details read deliveryRequiresCollection strictly from the server", () => {
  const id = "10000000-0000-4000-8000-000000000011";
  const company = "10000000-0000-4000-8000-000000000001";
  const details = (flag: unknown) => parseData({ resource: "parcels", id }, {
    companyId: company,
    parcel: { id, destination: "Area, Ramallah", status: "OUT_FOR_DELIVERY", revision: 3, currency: "ILS", codAmount: "100.00", deliveryFee: "0.00", returnFee: "0.00", serviceFee: "0.00", expectedCustomerTotal: "100.00" },
    responsibleActor: null,
    merchant: null,
    worker: null,
    collection: null,
    returnRecord: null,
    events: [],
    attempts: [],
    allowedTransitions: ["DELIVERED"],
    actions: { transitions: ["DELIVERED"], assign: false, startReturn: false, advanceReturn: false },
    ...(flag === undefined ? {} : { deliveryRequiresCollection: flag }),
  }, company);
  expect(details(true)).toMatchObject({ kind: "parcel", deliveryRequiresCollection: true });
  expect(details(false)).toMatchObject({ kind: "parcel", deliveryRequiresCollection: false });
  // An older backend without the field, or a malformed value, never turns the dialog on.
  expect(details(undefined)).toMatchObject({ kind: "parcel", deliveryRequiresCollection: false });
  expect(details("true")).toMatchObject({ kind: "parcel", deliveryRequiresCollection: false });
});

test("OD-156 every delivery conflict code has its own message in English and Arabic", () => {
  expect(Object.keys(DELIVERY_CONFLICT_MESSAGES).sort()).toEqual([...DELIVERY_CONFLICT_CODES].sort());
  const keys = Object.values(DELIVERY_CONFLICT_MESSAGES);
  expect(new Set(keys).size).toBe(keys.length);
  for (const key of keys) expect(operationsArabic[key as keyof typeof operationsArabic]).toMatch(/[؀-ۿ]/);
  expect(operationsArabic["Confirm delivery and record collection"]).toBe("تأكيد التسليم وتحصيل المبلغ");
  expect(operationsArabic["Record the full amount the customer paid. Partial payments aren't accepted."]).toBe("سجّل المبلغ كاملًا الذي دفعه العميل؛ لا يُقبل الدفع الجزئي");
  expect(operationsArabic["Delivery requires the company admin to record the collection."]).toBe("يتطلب التسليم تسجيل التحصيل من مدير الشركة");
});
