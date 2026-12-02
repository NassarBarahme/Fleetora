import { expect, test } from "@playwright/test";
import { formatPhoneDisplay, phoneHref } from "@/lib/phone";
import { operationEndpoint, parseData, writeFields } from "./operations-contract";
import { merchantValidationErrors } from "./merchant-validation";

const companyId = "10000000-0000-4000-8000-000000000001";
const merchantId = "10000000-0000-4000-8000-000000000010";
const row = {
  id: merchantId,
  companyId,
  name: "Fixture merchant",
  contactName: "Fixture contact",
  phone: "+970599100202",
  pickupAddress: "Rafidia Street, Nablus",
  city: "نابلس",
  pickupLocality: "نابلس",
  pickupArea: "Rafidia Street",
  pickupLandmark: null,
  active: true,
  activationStatus: "PENDING",
  currency: "ILS",
  deliveryFee: "20.00",
  returnFee: "5.00",
  serviceFee: "0.00",
  feePayer: "MERCHANT",
  returnFeePolicy: "ON_MERCHANT_HANDOFF",
  revision: 2,
  listStatus: "NO_INVITATION",
  actions: { edit: true, inviteOwner: true },
};
const page = (items: unknown[]) => ({ companyId, items, page: 1, pageSize: 25, hasNext: false });

test("OD-40 displays Palestinian/Israeli phones in national groups and others internationally", () => {
  expect(formatPhoneDisplay("+970599100202")).toBe("059 910 0202");
  expect(formatPhoneDisplay("+972541234567")).toBe("054 123 4567");
  expect(formatPhoneDisplay("+97022334455")).toBe("02 233 4455");
  expect(formatPhoneDisplay("+14155550100")).toBe("+14155550100");
  // Legacy rows stored in local form display the same way; stored data is unchanged.
  expect(formatPhoneDisplay("0595607282")).toBe("059 560 7282");
  expect(formatPhoneDisplay("0541234567")).toBe("054 123 4567");
  expect(formatPhoneDisplay("022334455")).toBe("02 233 4455");
  expect(formatPhoneDisplay("059-560 7282")).toBe("059 560 7282");
  expect(formatPhoneDisplay("+970 599 100 202")).toBe("059 910 0202");
  // Anything else keeps its stored form.
  for (const value of ["0123", "00970599100202", "059560728", "+0000000001", "call me"]) expect(formatPhoneDisplay(value)).toBe(value);
  // Display only: the stored E.164 value stays in tel: links (OD-40).
  expect(phoneHref("+970599100202")).toBe("tel:+970599100202");
  for (const value of ["", null, undefined]) expect(formatPhoneDisplay(value)).toBe("—");
});

test("OD-43 merchant counts read all four tabs and reject partial or foreign counts", () => {
  expect(operationEndpoint({ resource: "merchantCounts" })).toBe("merchants/business/counts");
  expect(operationEndpoint({ resource: "merchantCounts", action: "create" })).toBeNull();
  const counts = { ACTIVE: 2, PENDING_ACTIVATION: 1, NO_INVITATION: 3, PAUSED: 0 };
  expect(parseData({ resource: "merchantCounts" }, { companyId, total: 6, counts }, companyId)).toEqual({ kind: "merchantCounts", total: 6, counts });
  for (const bad of [
    { companyId, total: 6, counts: { ACTIVE: 2, PENDING_ACTIVATION: 1, NO_INVITATION: 3 } },
    { companyId, total: 5, counts },
    { companyId, total: 6, counts: { ...counts, PAUSED: -1 } },
    { companyId: "other", total: 6, counts },
  ])
    expect(parseData({ resource: "merchantCounts" }, bad, companyId)).toBeNull();
});

test("UI-00 merchant list rows carry the tab status and only server-reported actions", () => {
  const data = parseData({ resource: "merchants", query: { group: "NO_INVITATION" } }, page([row]), companyId);
  expect(data).toMatchObject({
    kind: "page",
    data: { items: [{ id: merchantId, listStatus: "NO_INVITATION", pickupLocality: "نابلس" }] },
    merchantActions: { [merchantId]: { edit: true, inviteOwner: true } },
  });
  // A row without server actions, or with an unknown tab status, is not trusted.
  expect(parseData({ resource: "merchants" }, page([{ ...row, actions: undefined }]), companyId)).toBeNull();
  expect(parseData({ resource: "merchants" }, page([{ ...row, actions: { edit: "yes", inviteOwner: false } }]), companyId)).toBeNull();
  expect(parseData({ resource: "merchants" }, page([{ ...row, listStatus: "SUSPENDED" }]), companyId)).toBeNull();
});

test("OD-45 merchant writes send the pickup parts and never list-only or tenant fields", () => {
  expect(
    writeFields({
      resource: "merchants",
      action: "create",
      input: { ...row, companyId: "foreign", pickupLandmark: "Near the bakery" },
    }),
  ).toEqual({
    name: "Fixture merchant",
    contactName: "Fixture contact",
    phone: "+970599100202",
    pickupAddress: "Rafidia Street, Nablus",
    city: "نابلس",
    pickupLocality: "نابلس",
    pickupArea: "Rafidia Street",
    pickupLandmark: "Near the bakery",
    active: true,
    currency: "ILS",
    deliveryFee: "20.00",
    returnFee: "5.00",
    serviceFee: "0.00",
    feePayer: "MERCHANT",
    returnFeePolicy: "ON_MERCHANT_HANDOFF",
    revision: 2,
  });
});

test("OD-28 merchant validation errors map recognized fields to static guidance only", () => {
  expect(
    merchantValidationErrors({
      message: [
        "phone must be a valid Palestinian or Israeli mobile number",
        "secondaryPhone must be a valid Palestinian or Israeli mobile number",
        "pickupLocality must be shorter than or equal to 120 characters",
        "deliveryFee private diagnostic",
        "companyId should not exist",
      ],
    }),
  ).toEqual({ phone: "phone", secondaryPhone: "phone", pickupLocality: "max120", deliveryFee: "amount" });
  expect(merchantValidationErrors("not an object")).toEqual({});
});
