import { expect, test } from "@playwright/test";
import { normalizeParcelPhone, parcelValidationErrors } from "./parcel-validation";

test("BR-035 recipient phones follow the server mobile formats", () => {
  for (const [input, expected] of [
    ["0591234567", "+970591234567"], ["0561234567", "+970561234567"],
    ["0521234567", "+972521234567"], ["+970 59-1234567", "+970591234567"],
    ["00972521234567", "+972521234567"], ["+972521234567", "+972521234567"],
  ]) expect(normalizeParcelPhone(input)).toBe(expected);
  for (const input of ["+000000009", "123", "+970521234567", "05912345678", "letters", ""]) {
    expect(normalizeParcelPhone(input)).toBeNull();
  }
});

test("parcel validation maps only recognized writable field names without raw diagnostics", () => {
  expect(parcelValidationErrors({ message: ["recipientPhone must be a phone number", "pricingVersion must be longer", "companyId private diagnostic"] })).toEqual({ recipientPhone: "phone", pricingVersion: "quote" });
  expect(parcelValidationErrors({ message: ["secondaryPhone must be a string", "pieces must be positive", "destination should not be empty"] })).toEqual({ secondaryPhone: "phone", pieces: "pieces", destination: "text500" });
  expect(parcelValidationErrors({ message: ["finalCustomerAmount must match", "merchantId must be UUID", "latitude must not exceed90", "recipientName must be longer", "weight must not exceed100000"] })).toEqual({ finalCustomerAmount: "amount", merchantId: "selection", latitude: "latitude", recipientName: "text150", weight: "weight" });
  expect(parcelValidationErrors({ message: "private fixture diagnostic" })).toEqual({});
});

test("OD-105 an outside-delivery-area refusal maps to the town field without backend text", () => {
  expect(parcelValidationErrors({ message: "OUTSIDE_DELIVERY_AREA: the destination is outside the delivery area" })).toEqual({ destinationLocality: "outsideDeliveryArea" });
  expect(parcelValidationErrors({ message: "The destination town belongs to another delivery zone" })).toEqual({});
  expect(parcelValidationErrors({ message: "private OUTSIDE_DELIVERY_AREA diagnostic" })).toEqual({});
});
