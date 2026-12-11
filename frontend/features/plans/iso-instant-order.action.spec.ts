import { expect, test } from "@playwright/test";
import { compareInstantsDesc, instantKey } from "@/lib/date-time";
import { lastPayment } from "./subscription-view";
import { companyTimeline } from "@/features/companies/company-timeline-model";
import type { StatusHistoryEntry } from "@/features/companies/company-contract";

// OD-221 (OD-152 class): ISO text with different fraction lengths or offsets must be ordered as instants.
const status = (id: string, at: string) => ({ id, at, action: "COMPANY_APPROVED", from: "PENDING", to: "ACTIVE", reason: null, actorName: null } as unknown as StatusHistoryEntry);
const ids = (entries: { id: string }[]) => entries.map((entry) => entry.id);
const payment = (id: string, createdAt: string, voidedAt: string | null = null) => ({ id, createdAt, voidedAt });

test.describe("instant comparison of ISO text (OD-221)", () => {
  test("instantKey keeps microseconds and reads offsets; invalid is null", () => {
    expect(instantKey("2026-12-01T12:00:00.5Z")! > instantKey("2026-12-01T12:00:00.123Z")!).toBe(true);
    expect(instantKey("2026-12-01T12:00:00.000002Z")! > instantKey("2026-12-01T12:00:00.000001Z")!).toBe(true);
    expect(instantKey("2026-12-01T12:00:00Z")).toBe(instantKey("2026-12-01T12:00:00.000+00:00"));
    expect(instantKey("2026-12-01T14:00:00+02:00")).toBe(instantKey("2026-12-01T12:00:00Z"));
    expect(instantKey("not a date")).toBeNull();
    expect(instantKey("2026-12-01")).toBeNull();
    expect(instantKey(null)).toBeNull();
  });

  test("newest first; equal instants keep their order; invalid values last", () => {
    const values = ["2026-12-01T12:00:00Z", "bad", "2026-12-01T12:00:00.5Z", "2026-12-01T12:00:00.000+00:00", "2026-12-01T12:00:00.123Z"];
    const sorted = values.map((at, index) => ({ at, index })).sort((a, b) => compareInstantsDesc(a.at, b.at));
    expect(sorted.map((row) => row.index)).toEqual([2, 4, 0, 3, 1]);
  });
});

test.describe("company History timeline order (OD-221)", () => {
  test("mixed fraction lengths are ordered as instants, newest first", () => {
    const timeline = companyTimeline(
      [status("whole", "2026-12-01T12:00:00Z"), status("half", "2026-12-01T12:00:00.5Z"), status("early", "2026-12-01T12:00:00.123Z")],
      [], "ALL");
    expect(ids(timeline)).toEqual(["half", "early", "whole"]);
  });
  test("+00:00 and Z are the same instant; ties keep the server order", () => {
    const timeline = companyTimeline(
      [status("first", "2026-12-01T12:00:00.000+00:00"), status("second", "2026-12-01T12:00:00Z"), status("later", "2026-12-01T14:00:01+02:00")],
      [], "STATUS");
    expect(ids(timeline)).toEqual(["later", "first", "second"]);
  });
});

test.describe("last payment by instant (OD-221)", () => {
  test("12:00:00.5Z is newer than 12:00:00.123Z; ties keep the first; voided and invalid are skipped as before", () => {
    expect(lastPayment([payment("a", "2026-12-01T12:00:00.5Z"), payment("b", "2026-12-01T12:00:00.123Z")])?.id).toBe("a");
    expect(lastPayment([payment("b", "2026-12-01T12:00:00.123Z"), payment("a", "2026-12-01T12:00:00.5Z")])?.id).toBe("a");
    expect(lastPayment([payment("z", "2026-12-01T12:00:00Z"), payment("o", "2026-12-01T12:00:00.000+00:00")])?.id).toBe("z");
    expect(lastPayment([payment("v", "2026-12-02T00:00:00Z", "2026-12-02T01:00:00Z"), payment("k", "2026-12-01T12:00:00Z")])?.id).toBe("k");
    expect(lastPayment([payment("bad", "nope"), payment("k", "2026-12-01T12:00:00Z")])?.id).toBe("k");
  });
});
