import { expect, test } from "@playwright/test";
import {
  merchantDetailTabs,
  merchantPrimaryAction,
  merchantStatusKey,
  parseMerchantJourney,
  visibleMerchantTabs,
} from "@/features/merchants/merchant-journey";

const journey = {
  steps: [
    { step: "ADDED", state: "done" },
    { step: "INVITATION", state: "done" },
    { step: "ACTIVE", state: "current" },
    { step: "FIRST_PARCEL", state: "upcoming" },
  ],
  invitation: { state: "PENDING", invitationId: "10000000-0000-4000-8000-000000000004" },
  nextAction: "RESEND",
};

test("a server journey parses unchanged", () => {
  expect(parseMerchantJourney(journey)).toEqual(journey);
});

test("absent journey (non-admin roles) is not an error", () => {
  expect(parseMerchantJourney(undefined)).toBeNull();
});

for (const [name, value] of [
  ["unknown step", { ...journey, steps: [...journey.steps.slice(0, 3), { step: "PAID", state: "upcoming" }] }],
  ["reordered steps", { ...journey, steps: [journey.steps[1], journey.steps[0], ...journey.steps.slice(2)] }],
  ["missing step", { ...journey, steps: journey.steps.slice(0, 3) }],
  ["unknown state", { ...journey, steps: [{ step: "ADDED", state: "skipped" }, ...journey.steps.slice(1)] }],
  ["unknown action", { ...journey, nextAction: "DELETE" }],
  ["unknown invitation state", { ...journey, invitation: { state: "USED", invitationId: null } }],
  ["non-uuid invitation id", { ...journey, invitation: { state: "PENDING", invitationId: "1" } }],
  ["two current steps", { ...journey, steps: journey.steps.map((step) => ({ ...step, state: "current" })) }],
] as const) {
  test(`malformed journey is rejected: ${name}`, () => {
    expect(parseMerchantJourney(value)).toBe("invalid");
  });
}

test("resend and invite need an invitation id or nothing respectively", () => {
  expect(parseMerchantJourney({ ...journey, invitation: { state: "PENDING", invitationId: null } })).toBe("invalid");
  expect(
    parseMerchantJourney({ ...journey, nextAction: "INVITE", invitation: { state: "NONE", invitationId: null } }),
  ).not.toBe("invalid");
});

const admin = { manageMerchants: true, manageParcels: true, manageInvitations: true };
test("the journey's next action is the single primary action when the role may take it", () => {
  expect(merchantPrimaryAction("RESEND", admin)).toBe("RESEND");
  expect(merchantPrimaryAction("INVITE", admin)).toBe("INVITE");
  expect(merchantPrimaryAction("CREATE_PARCEL", admin)).toBe("CREATE_PARCEL");
  expect(merchantPrimaryAction("VIEW_PARCELS", admin)).toBe("VIEW_PARCELS");
});
test("without a journey action the primary falls back to Edit, then to nothing", () => {
  expect(merchantPrimaryAction(null, admin)).toBe("EDIT");
  expect(merchantPrimaryAction(null, { ...admin, manageMerchants: false })).toBeNull();
  expect(
    merchantPrimaryAction("CREATE_PARCEL", { manageMerchants: false, manageParcels: false, manageInvitations: false }),
  ).toBeNull();
  expect(merchantPrimaryAction("RESEND", { ...admin, manageInvitations: false })).toBe("EDIT");
});

test("tabs are fixed and filtered by role (OD-14)", () => {
  expect(merchantDetailTabs).toEqual(["overview", "access", "terms", "parcels", "finance"]);
  expect(visibleMerchantTabs("COMPANY_ADMIN", true)).toEqual(merchantDetailTabs);
  expect(visibleMerchantTabs("ACCOUNTANT", true)).toEqual(["overview", "terms", "parcels", "finance"]);
  expect(visibleMerchantTabs("OPERATIONS", false)).toEqual(["overview", "parcels"]);
  expect(visibleMerchantTabs("WAREHOUSE", false)).toEqual(["overview", "terms", "parcels"]);
});

test("header status follows pause first, then activation", () => {
  expect(merchantStatusKey({ active: false, activationStatus: "ACTIVE" })).toBe("PAUSED");
  expect(merchantStatusKey({ active: true, activationStatus: "ACTIVE" })).toBe("ACTIVE");
  expect(merchantStatusKey({ active: true, activationStatus: "PENDING" })).toBe("PENDING_ACTIVATION");
  expect(merchantStatusKey({ active: true, activationStatus: "OTHER" })).toBe("PENDING_ACTIVATION");
});
