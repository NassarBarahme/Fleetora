import type { Locale } from "./i18n";

/** OD-29: business day boundaries and displayed business times (replaceable by a per-company zone). */
export const BUSINESS_TIME_ZONE = "Asia/Hebron";

type DateValue = string | Date | null | undefined;
function validDate(value: DateValue) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
export function formatDate(value: DateValue, locale: Locale, timeZone?: string): string {
  const date = validDate(value);
  if (!date) return "—";
  // Calendar-only values are dates, not instants; never shift them across zones.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const display = value.split("-").reverse().join("/");
    return parseDateInput(display) === value ? display : "—";
  }
  return new Intl.DateTimeFormat(`${locale}-u-ca-gregory-nu-latn`, {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone,
  }).formatToParts(date).filter(part => ["day", "month", "year"].includes(part.type))
    .sort((a, b) => ["day", "month", "year"].indexOf(a.type) - ["day", "month", "year"].indexOf(b.type))
    .map(part => part.value).join("/");
}
export function formatTime(value: DateValue, locale: Locale, timeZone?: string): string {
  const date = validDate(value);
  if (!date) return "—";
  const parts = new Intl.DateTimeFormat("en-US-u-nu-latn", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  const period = part("dayPeriod");
  return `${part("hour")}:${part("minute")} ${locale === "ar" ? period === "AM" ? "ص" : "م" : period}`;
}
export function formatDateTime(value: DateValue, locale: Locale, timeZone?: string): string {
  return validDate(value) ? `${formatDate(value, locale, timeZone)}, ${formatTime(value, locale, timeZone)}` : "—";
}
export function latinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit) >= 0 ? "٠١٢٣٤٥٦٧٨٩".indexOf(digit) : "۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
}
export function parseDateInput(value: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(latinDigits(value));
  if (!match) return "";
  const [, day, month, year] = match;
  if (Number(year) < 1) return "";
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : "";
}

/** Calendar date (YYYY-MM-DD) of an instant in the OD-29 business time zone. */
export function businessToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA-u-ca-gregory-nu-latn", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
/** Shifts a calendar date by whole days without time-zone effects. */
export function shiftIsoDate(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
/** OD-21/29: compact label for a business calendar day; older dates retain the year. */
export function formatBusinessDayHeading(day: string, now: Date, locale: Locale): string {
  const date = formatDate(day, locale);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || date === "—") return "—";
  const today = businessToday(now);
  const label = day === today ? locale === "ar" ? "اليوم" : "Today"
    : day === shiftIsoDate(today, -1) ? locale === "ar" ? "أمس" : "Yesterday" : "";
  return label ? `${label} · ${date.slice(0, 5)}` : date;
}
function monthBounds(iso: string, offset: number) {
  const [year, month] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + offset, 1));
  const last = new Date(Date.UTC(year, month + offset, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
export type DateRangePresetKey = "today" | "yesterday" | "last7" | "thisMonth" | "lastMonth";
/** Range presets for from/to filters, anchored to the Hebron calendar date (OD-29). */
export function businessDateRangePresets(now: Date = new Date()): { key: DateRangePresetKey; from: string; to: string }[] {
  const today = businessToday(now), yesterday = shiftIsoDate(today, -1);
  return [
    { key: "today", from: today, to: today },
    { key: "yesterday", from: yesterday, to: yesterday },
    { key: "last7", from: shiftIsoDate(today, -6), to: today },
    { key: "thisMonth", from: monthBounds(today, 0).from, to: today },
    { key: "lastMonth", ...monthBounds(today, -1) },
  ];
}
/** Hebron wall-clock parts of an instant, or null when it is not a valid instant. */
export function businessWallTime(value: string): { date: string; hour: number; minute: number } | null {
  const instant = validDate(value);
  if (!instant) return null;
  const parts = new Intl.DateTimeFormat("en-CA-u-ca-gregory-nu-latn", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")), minute: Number(part("minute")) };
}
/** OD-34: the exact instant of a Hebron wall-clock time, DST-aware. */
export function businessWallTimeToIso(date: string, hour: number, minute: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let instant = wall;
  // Two passes settle the zone offset on either side of a DST change.
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = businessWallTime(new Date(instant).toISOString());
    if (!seen) break;
    const [y, m, d] = seen.date.split("-").map(Number);
    instant -= Date.UTC(y, m - 1, d, seen.hour, seen.minute) - wall;
  }
  return new Date(instant).toISOString();
}
/** Parses "dd/MM/yyyy h:mm AM|PM|ص|م" as Hebron wall time (OD-21, OD-34). */
export function parseDateTimeInput(value: string): string {
  const match = /^(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM|ص|م)$/i.exec(latinDigits(value.trim()));
  if (!match) return "";
  const date = parseDateInput(match[1]), hour = Number(match[2]), minute = Number(match[3]);
  if (!date || hour < 1 || hour > 12 || minute > 59) return "";
  const afternoon = /^(PM|م)$/i.test(match[4]);
  return businessWallTimeToIso(date, (hour % 12) + (afternoon ? 12 : 0), minute);
}
/** Parses "dd/MM/yyyy - dd/MM/yyyy" (or one date) into an ordered calendar range. */
export function parseDateRangeInput(value: string): { from: string; to: string } | null {
  const text = latinDigits(value.trim());
  if (!text) return { from: "", to: "" };
  const [first, second, extra] = text.split(/\s*[-–—]\s*/);
  if (extra !== undefined) return null;
  const from = parseDateInput(first ?? ""), to = second === undefined ? from : parseDateInput(second);
  return from && to && from <= to ? { from, to } : null;
}
/** Relative age ("2 days ago"), Latin digits in both locales (OD-21); "—" when invalid. */
export function formatRelativeAge(value: DateValue, now: number, locale: Locale): string {
  const date = validDate(value);
  if (!date) return "—";
  const seconds = Math.max(0, Math.floor((now - date.getTime()) / 1000));
  const format = new Intl.RelativeTimeFormat(`${locale}-u-nu-latn`, { numeric: "auto" });
  if (seconds < 60) return format.format(0, "second");
  if (seconds < 3600) return format.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return format.format(-Math.floor(seconds / 3600), "hour");
  const days = Math.floor(seconds / 86400);
  return days < 60 ? format.format(-days, "day") : format.format(-Math.floor(days / 30), "month");
}
/** Parses a typed time: 12h with AM/PM or ص/م (minutes optional) or 24h HH:mm; Arabic digits allowed. */
export function parseTimeInput(value: string): { hour: number; minute: number } | null {
  const text = latinDigits(value.trim());
  const twelve = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM|ص|م)$/i.exec(text);
  if (twelve) {
    const hour = Number(twelve[1]), minute = Number(twelve[2] ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    return { hour: (hour % 12) + (/^(PM|م)$/i.test(twelve[3]) ? 12 : 0), minute };
  }
  const day = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!day) return null;
  const hour = Number(day[1]), minute = Number(day[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}
/** Times of day in fixed steps, starting at midnight. */
export function timeSteps(minutes: number): { hour: number; minute: number }[] {
  return Array.from({ length: (24 * 60) / minutes }, (_, index) => ({ hour: Math.floor((index * minutes) / 60), minute: (index * minutes) % 60 }));
}
/**
 * OD-41: compact Hebron time window for table cells. Same day: "29/11 · 9:26–11:26 ص"
 * (the period is repeated only when it changes); across days both dates are shown.
 * Absolute dates with the year stay available through formatDateTime.
 */
export function formatCompactWindow(from: DateValue, to: DateValue, locale: Locale): string {
  const wall = (value: DateValue) => {
    const date = validDate(value);
    return date ? businessWallTime(date.toISOString()) : null;
  };
  const start = wall(from), end = wall(to);
  const day = (value: { date: string }) => value.date.slice(8, 10) + "/" + value.date.slice(5, 7);
  const clock = (value: { hour: number; minute: number }) => formatClock(value.hour, value.minute, locale);
  if (!start || !end) {
    const only = start ?? end;
    return only ? `${day(only)} · ${clock(only)}` : "—";
  }
  if (start.date !== end.date) return `${day(start)} · ${clock(start)} – ${day(end)} · ${clock(end)}`;
  const first = clock(start), last = clock(end);
  const samePeriod = (start.hour < 12) === (end.hour < 12);
  return `${day(start)} · ${samePeriod ? first.replace(/ \S+$/, "") : first}–${last}`;
}
/** 12-hour clock text with AM/PM or ص/م and Latin digits (OD-21). */
export function formatClock(hour: number, minute: number, locale: Locale): string {
  const period = hour < 12 ? locale === "ar" ? "ص" : "AM" : locale === "ar" ? "م" : "PM";
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${period}`;
}

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * OD-221 (the OD-152 bug class): an ISO-8601 instant as epoch nanoseconds,
 * so instants compare exactly whatever their fraction length ("…:00.5Z",
 * "…:00.123Z", trailing zeros dropped) or offset ("Z", "+00:00"). Server
 * timestamps carry microseconds, which `Date.parse` alone would drop.
 * Null for anything that is not a full instant with a zone.
 */
export function instantKey(value: string | null | undefined): bigint | null {
  const match = value ? ISO_INSTANT.exec(value) : null;
  if (!match) return null;
  const [, base, fraction = "", zone] = match;
  const millis = Date.parse(`${base}${zone}`);
  if (!Number.isFinite(millis)) return null;
  return BigInt(millis) * BigInt(1_000_000) + BigInt(fraction.padEnd(9, "0"));
}

/** Sort comparator, newest first; equal instants return 0 (stable sorts keep their order); invalid values last. */
export function compareInstantsDesc(a: string | null | undefined, b: string | null | undefined): number {
  const x = instantKey(a), y = instantKey(b);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return x === y ? 0 : x > y ? -1 : 1;
}
