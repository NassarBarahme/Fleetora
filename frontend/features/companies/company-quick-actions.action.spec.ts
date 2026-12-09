import { expect, test } from "@playwright/test";
import type { Subscription } from "@/features/plans/subscription-contract";
import { extendBody, extendBlocked, extendCheck, QUICK_ACTIONS, quickActionCopy } from "./company-quick-actions-model";

type Current = NonNullable<Subscription["current"]>;
const current = (overrides: Partial<Current> = {}): Current => ({
  sequence: 4, planId: "20000000-0000-4000-8000-000000000001", versionId: "v1", nameAr: "الأساسية", nameEn: "Basic", version: 2,
  legacy: false, planStatus: "ACTIVE", startsOn: "2026-01-01", endsOn: "2026-12-31", ended: false, phase: "ACTIVE", graceEndsOn: null, readOnlySince: null, ...overrides,
});
const today = "2026-12-09";

test.describe("quick actions on the companies list", () => {
  test("offers extend, payment and plan change", () => {
    expect(QUICK_ACTIONS).toEqual(["extend", "payment", "plan"]);
    for (const action of QUICK_ACTIONS) expect(quickActionCopy[action].label[0] && quickActionCopy[action].label[1]).toBeTruthy();
  });
  test("extending needs a later end date than the current one", () => {
    expect(extendCheck(current(), today, "2027-03-31")).toBe("ok");
    expect(extendCheck(current(), today, "2026-12-31")).toBe("not-later");
    expect(extendCheck(current(), today, "2026-12-30")).toBe("not-later");
    expect(extendCheck(current({ endsOn: "2026-12-01", phase: "GRACE" }), today, "2026-12-05")).toBe("past");
    expect(extendCheck(current({ endsOn: "2026-12-01", phase: "GRACE" }), today, "2026-12-09")).toBe("ok");
    expect(extendCheck(current(), today, "")).toBe("missing");
  });
  test("extending is blocked for Legacy, archived plans and subscriptions without an end date", () => {
    expect(extendBlocked(current())).toBeNull();
    expect(extendBlocked(current({ legacy: true, endsOn: null }))).toBe("legacy");
    expect(extendBlocked(current({ planStatus: "ARCHIVED" }))).toBe("archived");
    expect(extendBlocked(current({ endsOn: null }))).toBe("no-end");
  });
  test("builds the existing assign-plan request for the same plan with the sequence the owner saw", () => {
    expect(extendBody(current(), "2027-03-31", "  Annual renewal ")).toEqual({
      action: "assignPlan", planId: "20000000-0000-4000-8000-000000000001", endsOn: "2027-03-31", reason: "Annual renewal", expectedSequence: 4,
    });
  });
});
