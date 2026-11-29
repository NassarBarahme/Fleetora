import { expect, test } from "@playwright/test";
import { describeHistory, actorText } from "./parcel-history";
import { parseData, type HistoryEvent } from "./operations-contract";
import { translate } from "@/lib/i18n";

const companyId = "10000000-0000-4000-8000-000000000001";
const operator = { name: "Fixture Operator", role: "OPERATIONS" };
let sequence = 0;
function event(kind: string, extra: Partial<HistoryEvent> = {}): HistoryEvent {
  sequence += 1;
  return {
    id: `30000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    event: kind,
    occurredAt: "2026-11-28T10:00:00Z",
    fromStatus: "CREATED",
    toStatus: "CREATED",
    custody: "MERCHANT",
    locationLabel: null,
    actor: operator,
    oldWorkerName: null,
    newWorkerName: null,
    reason: null,
    note: null,
    changes: [],
    ...extra,
  };
}
const strip = (text: string) => text.replace(/[⁨⁩]/g, "");
const sentence = (value: HistoryEvent, locale: "en" | "ar" = "en") =>
  strip(describeHistory(value, locale, "ILS").sentence);

test("FR-SH-06 builds one human sentence per event type in English", () => {
  const cases: [HistoryEvent, string][] = [
    [event("PARCEL_CREATED"), "Parcel created by Fixture Operator (Operations staff)."],
    [event("MERCHANT_PARCEL_CREATED", { actor: { name: "Shop Owner", role: "MERCHANT" } }), "Parcel created by Shop Owner (Merchant)."],
    [event("PARCEL_EDITED"), "Parcel details edited by Fixture Operator (Operations staff)."],
    [event("STATUS_CHANGED", { toStatus: "AT_WAREHOUSE" }), "Parcel received at the warehouse by Fixture Operator (Operations staff)."],
    [event("STATUS_CHANGED", { fromStatus: "OUT_FOR_DELIVERY", toStatus: "FAILED_DELIVERY", reason: "UNREACHABLE" }), "Failed delivery attempt recorded by Fixture Operator (Operations staff)."],
    [event("STATUS_CHANGED", { toStatus: "RETURN_IN_PROGRESS" }), "Return started by Fixture Operator (Operations staff)."],
    [event("STATUS_CHANGED", { toStatus: "RETURNED_TO_MERCHANT" }), "Parcel returned to the merchant by Fixture Operator (Operations staff)."],
    [event("DRIVER_ASSIGNED", { newWorkerName: "Driver Two" }), "Parcel assigned to Driver Two by Fixture Operator (Operations staff)."],
    [event("DRIVER_ASSIGNED", { oldWorkerName: "Driver One", newWorkerName: "Driver Two" }), "Parcel reassigned from Driver One to Driver Two by Fixture Operator (Operations staff)."],
    [event("CUSTODY_RECORDED", { custody: "WAREHOUSE" }), "Custody recorded as Warehouse custody by Fixture Operator (Operations staff)."],
    [event("COD_COLLECTED"), "COD collection recorded by Fixture Operator (Operations staff)."],
    [event("MERCHANT_CANCEL_REQUESTED"), "Cancellation requested by Fixture Operator (Operations staff)."],
    [event("STATUS_CHANGED", { actor: null, toStatus: "DELIVERED" }), "Delivery recorded by System."],
    [event("SOMETHING_NEW"), "Parcel updated by Fixture Operator (Operations staff)."],
  ];
  for (const [value, expected] of cases) expect(sentence(value)).toBe(expected);
});

test("FR-SH-06 localizes sentences, reasons and edits in Arabic", () => {
  const failed = describeHistory(
    event("STATUS_CHANGED", {
      fromStatus: "OUT_FOR_DELIVERY",
      toStatus: "FAILED_DELIVERY",
      reason: "UNREACHABLE",
    }),
    "ar",
    "ILS",
  );
  expect(strip(failed.sentence)).toBe(
    "تم تسجيل محاولة تسليم فاشلة بواسطة Fixture Operator (موظف العمليات).",
  );
  expect(failed.details).toEqual([
    `السبب: ${translate("ar", "Customer unreachable")}`,
  ]);
  expect(failed.status).toBe("FAILED_DELIVERY");
  expect(sentence(event("PARCEL_CREATED", { actor: null }), "ar")).toBe(
    "تم إنشاء الطرد بواسطة النظام.",
  );
  const edit = describeHistory(
    event("MERCHANT_PARCEL_EDITED", {
      changes: [
        { field: "destination", from: "Old address", to: "New address" },
        { field: "collectionMode", from: "COD", to: "PREPAID" },
        { field: "finalCustomerAmount", from: "150.00", to: "180.00" },
        { field: "pricingPlanId", from: "a", to: "b" },
      ],
    }),
    "ar",
    "ILS",
  );
  expect(edit.changes.map((change) => change.label)).toEqual([
    "عنوان التسليم",
    "طريقة التحصيل",
    "المبلغ النهائي على العميل",
  ]);
  expect(strip(edit.changes[0].from)).toBe("Old address");
  expect(edit.changes[1]).toMatchObject({ from: "الدفع عند الاستلام" });
  expect(strip(edit.changes[2].to)).toContain("180");
  expect(edit.status).toBeNull();
});

test("FR-SH-06 English edits list only changed user-facing fields as old → new values", () => {
  const edit = describeHistory(
    event("PARCEL_EDITED", {
      changes: [
        { field: "recipientPhone", from: "0599000001", to: "0599000002" },
        { field: "secondaryPhone", from: null, to: "0599000003" },
        { field: "deliveryZoneId", from: "x", to: "y" },
      ],
    }),
    "en",
    "ILS",
  );
  expect(
    edit.changes.map((c) => `${c.label}: ${strip(c.from)} → ${strip(c.to)}`),
  ).toEqual([
    "Recipient phone: 0599000001 → 0599000002",
    "Secondary phone: — → 0599000003",
  ]);
});

test("FR-SH-06 actor text never falls back to an identifier", () => {
  expect(actorText(null, "en")).toBe("System");
  expect(strip(actorText({ name: "Ada", role: "COMPANY_ADMIN" }, "en"))).toBe(
    "Ada (Company administrator)",
  );
});

test("FR-SH-06 history parser rejects malformed actors and changes", () => {
  const page = (item: unknown) =>
    parseData(
      { resource: "events", id: "40000000-0000-4000-8000-000000000001" },
      { companyId, items: [item], page: 1, pageSize: 25, hasNext: false },
      companyId,
    );
  expect(page(event("PARCEL_CREATED"))?.kind).toBe("history");
  expect(page({ ...event("PARCEL_CREATED"), actor: "20000000-0000-4000-8000-000000000001" })).toBeNull();
  expect(page({ ...event("PARCEL_EDITED"), changes: [{ field: "destination", from: {}, to: "x" }] })).toBeNull();
  expect(page({ ...event("PARCEL_EDITED"), changes: "raw" })).toBeNull();
});
