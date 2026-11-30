import { expect, test } from "@playwright/test";
import { formatPickupTime, formatPickupWindow } from "./pickup-format";

test("formats pickup times to the minute in the active language", () => {
  const value = "2026-10-25T07:38:28Z";
  const en = formatPickupTime(value, "en");
  const ar = formatPickupTime(value, "ar");
  expect(en).not.toMatch(/:28\b/);
  expect(en).toMatch(/2026/);
  expect(ar).not.toBe(en);
  expect(ar).toMatch(/[\u0600-\u06FF]/);
});

test("shows one dash for an unset window and a single range otherwise", () => {
  expect(formatPickupWindow(null, null, "en")).toBe("—");
  expect(formatPickupWindow(undefined, undefined, "ar")).toBe("—");
  const range = formatPickupWindow(
    "2026-10-25T07:00:00Z",
    "2026-10-25T08:00:00Z",
    "en",
  );
  expect(range).toContain(" – ");
  expect(range).not.toContain("——");
  expect(formatPickupTime("not a date", "en")).toBe("—");
});

test("OD-41 compact window: one date for a same-day window, both dates across days, Hebron wall time", async () => {
  const { formatCompactWindow } = await import("@/lib/date-time");
  // Hebron is UTC+2 on 29/11/2026.
  expect(formatCompactWindow("2026-11-29T07:26:00Z", "2026-11-29T09:26:00Z", "ar")).toBe("29/11 · 9:26–11:26 ص");
  expect(formatCompactWindow("2026-11-29T07:26:00Z", "2026-11-29T09:26:00Z", "en")).toBe("29/11 · 9:26–11:26 AM");
  expect(formatCompactWindow("2026-11-29T08:00:00Z", "2026-11-29T11:00:00Z", "en")).toBe("29/11 · 10:00 AM–1:00 PM");
  expect(formatCompactWindow("2026-11-29T20:00:00Z", "2026-11-30T08:00:00Z", "en")).toBe("29/11 · 10:00 PM – 30/11 · 10:00 AM");
  // 22:30 UTC on the 29th is already the 30th in Hebron.
  expect(formatCompactWindow("2026-11-29T22:30:00Z", "2026-11-29T23:00:00Z", "ar")).toBe("30/11 · 12:30–1:00 ص");
  expect(formatCompactWindow("2026-11-29T07:26:00Z", null, "en")).toBe("29/11 · 9:26 AM");
  expect(formatCompactWindow(null, null, "ar")).toBe("—");
  expect(formatCompactWindow("not a date", "also not", "en")).toBe("—");
});
