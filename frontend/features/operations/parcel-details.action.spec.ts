import { expect, test } from "@playwright/test";
import { parcelMenuActions, parcelPrimaryAction, parcelProgress, type ParcelAction, type ParcelActionContext } from "./parcel-actions";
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
