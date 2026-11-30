import { expect, test } from "@playwright/test";
import { parseData } from "./operations-contract";
import {
  readParcelListFilters,
  listQuery,
  parcelListHref,
} from "./parcels-list";
import { todayRanges, activityTone } from "./today-work";
import { formatBusinessDayHeading } from "@/lib/date-time";

const event = {
  id: "10000000-0000-4000-8000-000000000003",
  shipmentId: "10000000-0000-4000-8000-000000000004",
  event: "STATUS_CHANGED",
  occurredAt: "2026-11-29T22:30:00Z",
  fromStatus: "OUT_FOR_DELIVERY",
  toStatus: "FAILED_DELIVERY",
  actor: { name: "Fixture Operator", role: "OPERATIONS" },
  reason: "NO_ANSWER",
  note: null,
  changes: [],
  trackingNumber: "1234567897",
  merchantName: "Fixture Merchant",
  important: true,
};
const dashboard = () => ({
  counts: { total: 12 },
  statusDistribution: [],
  money: [],
  attention: [],
  pendingReturns: [],
  needsAttention: {
    failedDeliveries: 2,
    unassigned: 3,
    pendingPickups: null,
    pendingReturns: 1,
  },
  pipeline: [{ status: "CREATED", count: 4 }],
  legacyCount: 0,
  recentActivity: [event],
});

test("OD-26/30/31 dashboard preserves server attention, pipeline and presentation-safe activity", () => {
  const data = parseData(
    { resource: "dashboard" },
    { companyId: "fixture-company", ...dashboard() },
    "fixture-company",
  );
  expect(data?.kind).toBe("dashboard");
  if (data?.kind !== "dashboard") throw new Error("Expected dashboard");
  expect(data.needsAttention).toEqual(dashboard().needsAttention);
  expect(data.pipeline).toEqual({ CREATED: 4 });
  expect(data.recentActivity[0]).toMatchObject(event);
});
test("OD-26 malformed dashboard counts and activity fail closed", () => {
  for (const invalid of [
    { needsAttention: { ...dashboard().needsAttention, unassigned: -1 } },
    { pipeline: [{ status: "CREATED", count: 0.5 }] },
    { recentActivity: [{ ...event, shipmentId: "invalid" }] },
    { recentActivity: [{ ...event, actor: { name: 7 } }] },
    { recentActivity: [{ ...event, important: "true" }] },
  ])
    expect(
      parseData(
        { resource: "dashboard" },
        { companyId: "fixture-company", ...dashboard(), ...invalid },
        "fixture-company",
      ),
    ).toBeNull();
});
test("OD-29 quick dates use Hebron midnight and Saturday week start", () => {
  expect(todayRanges(new Date("2026-11-29T22:30:00Z"))).toEqual([
    { key: "Today", from: "2026-11-30", to: "2026-11-30" },
    { key: "Yesterday", from: "2026-11-29", to: "2026-11-29" },
    { key: "This week", from: "2026-11-28", to: "2026-11-30" },
  ]);
});
test("OD-26 attention deep links keep unassigned and legacy status through list reads and URL updates", () => {
  const filters = readParcelListFilters(
    new URLSearchParams("unassigned=true&status=FAILED_DELIVERY"),
  );
  expect(listQuery(filters, "")).toMatchObject({
    unassigned: "true",
    statuses: "FAILED_DELIVERY",
  });
  expect(parcelListHref("/app/parcels", filters, "")).toContain(
    "unassigned=true",
  );
});

test("UI-00 event tones reflect the event rather than an unrelated parcel status", () => {
  for (const [kind, status, expected] of [
    ["STATUS_CHANGED", "FAILED_DELIVERY", "danger"],
    ["STATUS_CHANGED", "CANCELLED", "danger"],
    ["MERCHANT_PARCEL_CANCELLED", "CANCELLED", "danger"],
    ["DRIVER_ASSIGNED", "FAILED_DELIVERY", "info"],
    ["STATUS_CHANGED", "ASSIGNED", "info"],
    ["STATUS_CHANGED", "DELIVERED", "success"],
    ["PARCEL_EDITED", "DELIVERED", "neutral"],
    ["STATUS_CHANGED", "RETURN_IN_PROGRESS", "neutral"],
    ["FUTURE_EVENT", "FAILED_DELIVERY", "neutral"],
  ])
    expect(activityTone({ event: kind, toStatus: status })).toBe(expected);
});
test("OD-21/29 day headings use Hebron Today/Yesterday and full older dates with Latin digits", () => {
  const now = new Date("2026-11-29T22:30:00Z");
  for (const locale of ["en", "ar"] as const) {
    expect(formatBusinessDayHeading("2026-11-30", now, locale)).toBe(
      locale === "ar" ? "اليوم · 30/11" : "Today · 30/11",
    );
    expect(formatBusinessDayHeading("2026-11-29", now, locale)).toBe(
      locale === "ar" ? "أمس · 29/11" : "Yesterday · 29/11",
    );
    expect(formatBusinessDayHeading("2026-11-28", now, locale)).toBe(
      "28/11/2026",
    );
    expect(formatBusinessDayHeading("invalid", now, locale)).toBe("—");
  }
});
