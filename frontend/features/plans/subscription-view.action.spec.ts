import { expect, test } from "@playwright/test";
import { lastPayment, planChip } from "./subscription-view";
import { companyTimeline } from "@/features/companies/company-timeline-model";
import { isSubscription } from "./subscription-contract";

const today = "2026-12-02";
const current = (endsOn: string | null, legacy = false) => ({ legacy, endsOn, phase: "ACTIVE" as const, graceEndsOn: null });

test.describe("OD-78 current plan chip (Asia/Hebron calendar days)", () => {
  test("Active with no end date and always for Legacy", () => {
    expect(planChip(current(null), today)).toEqual({ status: "ACTIVE", daysLeft: null });
    expect(planChip(current("2026-12-05", true), today)).toEqual({ status: "ACTIVE", daysLeft: null });
  });
  test("Active with days left above 30, Ends in N days at 30 or fewer, Grace after the end date (OD-99)", () => {
    expect(planChip(current("2027-11-30"), today)).toEqual({ status: "ACTIVE", daysLeft: 363 });
    expect(planChip(current("2027-01-01"), today)).toEqual({ status: "ENDING_SOON", daysLeft: 30 });
    expect(planChip(current("2027-01-02"), today)).toEqual({ status: "ACTIVE", daysLeft: 31 });
    expect(planChip(current(today), today)).toEqual({ status: "ENDING_SOON", daysLeft: 0 });
    expect(planChip({ ...current("2026-12-01"), phase: "GRACE", graceEndsOn: "2026-12-08" }, today)).toEqual({ status: "GRACE", daysLeft: 6 });
  });
  test("counts whole calendar days across a DST change", () => {
    expect(planChip(current("2027-03-28"), "2027-03-25")).toEqual({ status: "ENDING_SOON", daysLeft: 3 });
  });
});

test.describe("last payment", () => {
  const payment = (id: string, createdAt: string, voidedAt: string | null = null) => ({ id, createdAt, voidedAt });
  test("is the newest recorded payment; voided payments do not count", () => {
    expect(lastPayment([payment("a", "2026-11-01T08:00:00Z"), payment("b", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z"), payment("c", "2026-11-15T08:00:00Z")])?.id).toBe("c");
    expect(lastPayment([payment("b", "2026-12-01T08:00:00Z", "2026-12-01T09:00:00Z")])).toBeNull();
    expect(lastPayment([])).toBeNull();
  });
});

test.describe("one History timeline (status + plan), newest first", () => {
  const status = [
    { id: "s2", action: "COMPANY_APPROVED", from: "PENDING" as const, to: "ACTIVE" as const, reason: null, actorName: "Owner", at: "2026-01-17T10:00:00Z" },
    { id: "s1", action: "COMPANY_REGISTRATION_REQUESTED", from: null, to: "PENDING" as const, reason: null, actorName: "Samer", at: "2026-01-16T08:00:00Z" },
  ];
  const plans = [
    { id: "a2", sequence: 2, from: { nameAr: "القديمة", nameEn: "Legacy", version: 1 }, to: { nameAr: "الأساسية", nameEn: "Basic", version: 2 }, startsOn: "2026-12-01", endsOn: "2027-11-30", reason: "Annual plan", actorName: "Owner", system: false, createdAt: "2026-12-01T08:00:00Z" },
    { id: "a1", sequence: 1, from: null, to: { nameAr: "القديمة", nameEn: "Legacy", version: 1 }, startsOn: "2026-01-16", endsOn: null, reason: "Initial plan link (OD-57)", actorName: null, system: true, createdAt: "2026-01-16T08:00:01Z" },
  ];
  test("merges and orders both kinds by date, newest first", () => {
    expect(companyTimeline(status, plans, "ALL").map((entry) => `${entry.kind}:${entry.id}`)).toEqual(["plan:a2", "status:s2", "plan:a1", "status:s1"]);
  });
  test("filters by kind", () => {
    expect(companyTimeline(status, plans, "STATUS").map((entry) => entry.id)).toEqual(["s2", "s1"]);
    expect(companyTimeline(status, plans, "PLAN").map((entry) => entry.id)).toEqual(["a2", "a1"]);
  });
  test("never carries the stored text of a system entry (it is translated in the UI)", () => {
    const system = companyTimeline(status, plans, "PLAN").find((entry) => entry.id === "a1");
    expect(system).toMatchObject({ kind: "plan", system: true, reason: null });
  });
});

test("the subscription contract requires the derived system flag on assignments", () => {
  const base = {
    companyId: "c", currency: "ILS", today, current: null, limits: null, exceptions: [], payments: [],
    assignments: [{ id: "a1", sequence: 1, from: null, to: { nameAr: "القديمة", nameEn: "Legacy", version: 1 }, startsOn: "2026-01-16", endsOn: null, reason: "x", actorName: null, createdAt: "2026-01-16T08:00:00Z" }],
  };
  expect(isSubscription(base)).toBe(false);
  expect(isSubscription({ ...base, assignments: [{ ...base.assignments[0], system: true }] })).toBe(true);
});
