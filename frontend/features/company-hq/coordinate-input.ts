import { latinDigits } from "@/lib/arabic-normalize";

export type CoordinateAxis = "latitude" | "longitude";
export type CoordinateError = "required" | "format" | "range";
export type CoordinateResult = { ok: true; value: number } | { ok: false; error: CoordinateError };

/** Six decimals is roughly 0.1 m: more precision than any building entrance needs. */
export function roundCoordinate(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatCoordinate(value: number): string {
  return roundCoordinate(value).toFixed(6);
}

const DECIMAL = /^[-+]?\d{1,3}(\.\d+)?$/;

export function parseCoordinate(text: string, axis: CoordinateAxis): CoordinateResult {
  const value = latinDigits(text).replace(/٫/g, ".").trim();
  if (!value) return { ok: false, error: "required" };
  if (!DECIMAL.test(value)) return { ok: false, error: "format" };
  const number = Number(value);
  if (!Number.isFinite(number)) return { ok: false, error: "format" };
  const limit = axis === "latitude" ? 90 : 180;
  if (Math.abs(number) > limit) return { ok: false, error: "range" };
  return { ok: true, value: roundCoordinate(number) };
}
