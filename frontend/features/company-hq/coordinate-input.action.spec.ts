import { expect, test } from "@playwright/test";
import { formatCoordinate, parseCoordinate, roundCoordinate } from "./coordinate-input";

test("coordinates round to six decimals", () => {
  expect(roundCoordinate(31.90123456)).toBe(31.901235);
  expect(roundCoordinate(-0.0000004)).toBe(0);
  expect(formatCoordinate(35.2)).toBe("35.200000");
});

test("manual coordinates accept Latin and Arabic-Indic digits and the Arabic decimal separator", () => {
  expect(parseCoordinate("31.9012345", "latitude")).toEqual({ ok: true, value: 31.901235 });
  expect(parseCoordinate(" ٣١٫٩ ", "latitude")).toEqual({ ok: true, value: 31.9 });
  expect(parseCoordinate("۳۵.۲", "longitude")).toEqual({ ok: true, value: 35.2 });
  expect(parseCoordinate("-35", "longitude")).toEqual({ ok: true, value: -35 });
});

test("manual coordinates reject missing, malformed and out-of-range values", () => {
  expect(parseCoordinate("", "latitude")).toEqual({ ok: false, error: "required" });
  expect(parseCoordinate("abc", "latitude")).toEqual({ ok: false, error: "format" });
  expect(parseCoordinate("1e3", "latitude")).toEqual({ ok: false, error: "format" });
  expect(parseCoordinate("31,9", "latitude")).toEqual({ ok: false, error: "format" });
  expect(parseCoordinate("Infinity", "longitude")).toEqual({ ok: false, error: "format" });
  expect(parseCoordinate("91", "latitude")).toEqual({ ok: false, error: "range" });
  expect(parseCoordinate("-181", "longitude")).toEqual({ ok: false, error: "range" });
  expect(parseCoordinate("180", "longitude")).toEqual({ ok: true, value: 180 });
});
