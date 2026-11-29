import { expect, test } from "@playwright/test";
import {
  BUSINESS_TIME_ZONE,
  businessDateRangePresets,
  businessToday,
  businessWallTime,
  businessWallTimeToIso,
  parseDateRangeInput,
  parseDateTimeInput,
  shiftIsoDate,
  parseTimeInput,
  timeSteps,
  formatClock,
} from "@/lib/date-time";

test("OD-29 business today is the Asia/Hebron calendar date", () => {
  expect(BUSINESS_TIME_ZONE).toBe("Asia/Hebron");
  // 22:30Z on 28 Nov is 00:30 on 29 Nov in Hebron.
  expect(businessToday(new Date("2026-11-28T22:30:00Z"))).toBe("2026-11-29");
  expect(businessToday(new Date("2026-11-28T21:59:59Z"))).toBe("2026-11-28");
  expect(businessToday(new Date("2026-07-01T21:00:00Z"))).toBe("2026-07-02");
});

test("calendar date arithmetic never rolls into the wrong month", () => {
  expect(shiftIsoDate("2026-03-01", -1)).toBe("2026-02-28");
  expect(shiftIsoDate("2028-02-28", 1)).toBe("2028-02-29");
  expect(shiftIsoDate("2026-12-31", 1)).toBe("2027-01-01");
});

test("range presets are computed from the Hebron date just after local midnight", () => {
  const presets = businessDateRangePresets(new Date("2026-11-28T22:30:00Z"));
  expect(presets.map(preset => preset.key)).toEqual(["today", "yesterday", "last7", "thisMonth", "lastMonth"]);
  expect(Object.fromEntries(presets.map(preset => [preset.key, [preset.from, preset.to]]))).toEqual({
    today: ["2026-11-29", "2026-11-29"],
    yesterday: ["2026-11-28", "2026-11-28"],
    last7: ["2026-11-23", "2026-11-29"],
    thisMonth: ["2026-11-01", "2026-11-29"],
    lastMonth: ["2026-10-01", "2026-10-31"],
  });
  const january = businessDateRangePresets(new Date("2027-01-05T10:00:00Z"));
  expect(january.find(preset => preset.key === "lastMonth")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
});

test("OD-34 Hebron wall time converts to an exact instant across DST and back", () => {
  // Winter UTC+2, summer UTC+3.
  expect(businessWallTimeToIso("2026-11-28", 13, 5)).toBe("2026-11-28T11:05:00.000Z");
  expect(businessWallTimeToIso("2026-07-01", 9, 0)).toBe("2026-07-01T06:00:00.000Z");
  expect(businessWallTimeToIso("2026-11-29", 0, 30)).toBe("2026-11-28T22:30:00.000Z");
  expect(businessWallTime("2026-11-28T22:30:00.000Z")).toEqual({ date: "2026-11-29", hour: 0, minute: 30 });
  expect(businessWallTime("2026-07-01T06:00:00Z")).toEqual({ date: "2026-07-01", hour: 9, minute: 0 });
  for (const iso of ["2026-03-27T12:00:00.000Z", "2026-10-24T12:00:00.000Z", "2026-01-15T23:45:00.000Z"]) {
    const wall = businessWallTime(iso)!;
    expect(businessWallTimeToIso(wall.date, wall.hour, wall.minute)).toBe(iso);
  }
  expect(businessWallTime("not-a-date")).toBeNull();
});

test("typed date-time and ranges accept Latin or Arabic digits and reject impossible values", () => {
  expect(parseDateTimeInput("28/11/2026 1:05 PM")).toBe("2026-11-28T11:05:00.000Z");
  expect(parseDateTimeInput("٢٨/١١/٢٠٢٦ ١:٠٥ م")).toBe("2026-11-28T11:05:00.000Z");
  expect(parseDateTimeInput("28/11/2026 12:00 ص")).toBe("2026-11-27T22:00:00.000Z");
  for (const value of ["28/11/2026 13:05 PM", "28/11/2026 1:60 AM", "31/02/2026 1:00 AM", "28/11/2026"])
    expect(parseDateTimeInput(value)).toBe("");
  expect(parseDateRangeInput("01/11/2026 - 05/11/2026")).toEqual({ from: "2026-11-01", to: "2026-11-05" });
  expect(parseDateRangeInput("01/11/2026 – 05/11/2026")).toEqual({ from: "2026-11-01", to: "2026-11-05" });
  expect(parseDateRangeInput("05/11/2026")).toEqual({ from: "2026-11-05", to: "2026-11-05" });
  expect(parseDateRangeInput("05/11/2026 - 01/11/2026")).toBeNull();
  expect(parseDateRangeInput("31/02/2026 - 01/03/2026")).toBeNull();
  expect(parseDateRangeInput("")).toEqual({ from: "", to: "" });
});

test("time typing accepts 12h AM/PM or ص/م, Arabic digits and 24h, and lists 15-minute steps", () => {
  expect(parseTimeInput("9:30 AM")).toEqual({ hour: 9, minute: 30 });
  expect(parseTimeInput("12:00 am")).toEqual({ hour: 0, minute: 0 });
  expect(parseTimeInput("١٢:١٥ م")).toEqual({ hour: 12, minute: 15 });
  expect(parseTimeInput("9 PM")).toEqual({ hour: 21, minute: 0 });
  expect(parseTimeInput("21:45")).toEqual({ hour: 21, minute: 45 });
  for (const value of ["", "13:00 PM", "9:60 AM", "24:00", "nine"]) expect(parseTimeInput(value)).toBeNull();
  const steps = timeSteps(15);
  expect(steps).toHaveLength(96);
  expect(steps[0]).toEqual({ hour: 0, minute: 0 });
  expect(steps[37]).toEqual({ hour: 9, minute: 15 });
  expect(formatClock(0, 0, "en")).toBe("12:00 AM");
  expect(formatClock(13, 5, "ar")).toBe("1:05 م");
});
