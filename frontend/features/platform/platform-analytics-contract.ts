import { BUSINESS_TIME_ZONE } from "@/lib/date-time";
import { record } from "./platform-contract";

type Section<T> = ({ status: "ready" } & T) | { status: "unavailable" };
export type RegistrationMonth = { month: string; count: number; partial: boolean };
export type AssignedPlanGroup = {
  planId: string | null;
  nameEn: string | null;
  nameAr: string | null;
  status: "ACTIVE" | "ARCHIVED" | null;
  legacy: boolean;
  count: number;
};
export type PlatformAnalytics = {
  timeZone: typeof BUSINESS_TIME_ZONE;
  asOf: string;
  registrations: Section<{ months: RegistrationMonth[] }>;
  assignedPlans: Section<{ total: number; groups: AssignedPlanGroup[] }>;
};

const unavailable = { status: "unavailable" } as const;
const positiveCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const count = (value: unknown): value is number => value === 0 || positiveCount(value);
const monthFormat = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit" });

function parseMonths(section: unknown, asOf: Date): PlatformAnalytics["registrations"] {
  if (!record(section) || section.status !== "ready" || !Array.isArray(section.months) || section.months.length !== 12) return unavailable;
  const parts = monthFormat.formatToParts(asOf);
  const year = Number(parts.find(part => part.type === "year")?.value);
  const month = Number(parts.find(part => part.type === "month")?.value);
  const months: RegistrationMonth[] = [];
  for (const [index, entry] of section.months.entries()) {
    const date = new Date(Date.UTC(year, month - 12 + index, 1));
    const expected = date.toISOString().slice(0, 7);
    if (!record(entry) || entry.month !== expected || !count(entry.count) || entry.partial !== (index === 11)) return unavailable;
    months.push({ month: expected, count: entry.count, partial: entry.partial });
  }
  return { status: "ready", months };
}

function parsePlans(section: unknown): PlatformAnalytics["assignedPlans"] {
  if (!record(section) || section.status !== "ready" || !count(section.total) || !Array.isArray(section.groups)) return unavailable;
  const ids = new Set<string | null>();
  const groups: AssignedPlanGroup[] = [];
  let total = 0;
  for (const group of section.groups) {
    if (!record(group) || !positiveCount(group.count) || typeof group.legacy !== "boolean") return unavailable;
    const { planId, nameEn, nameAr, status, legacy, count } = group;
    if (planId === null) {
      if (nameEn !== null || nameAr !== null || status !== null || legacy) return unavailable;
      groups.push({ planId, nameEn, nameAr, status, legacy, count });
    } else {
      if (typeof planId !== "string" || !planId || typeof nameEn !== "string" || !nameEn.trim() ||
        typeof nameAr !== "string" || !nameAr.trim() || (status !== "ACTIVE" && status !== "ARCHIVED")) return unavailable;
      groups.push({ planId, nameEn, nameAr, status, legacy, count });
    }
    if (ids.has(planId)) return unavailable;
    ids.add(planId);
    total += count;
  }
  return total === section.total ? { status: "ready", total, groups } : unavailable;
}

export function parsePlatformAnalytics(value: unknown): PlatformAnalytics | null {
  if (!record(value) || value.timeZone !== BUSINESS_TIME_ZONE || typeof value.asOf !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value.asOf)) return null;
  const instant = new Date(value.asOf);
  if (!Number.isFinite(instant.getTime())) return null;
  const registrations = parseMonths(value.registrations, instant);
  const assignedPlans = parsePlans(value.assignedPlans);
  return registrations.status === "unavailable" && assignedPlans.status === "unavailable"
    ? null
    : { timeZone: BUSINESS_TIME_ZONE, asOf: value.asOf, registrations, assignedPlans };
}

export function formatPlanPercentage(count: number, total: number, locale: string) {
  const format = new Intl.NumberFormat(`${locale}-u-nu-latn`, { style: "percent", maximumFractionDigits: 1 });
  const ratio = count / total;
  if (count > 0 && ratio < 0.0005) return `<${format.format(0.001)}`;
  if (count < total && ratio >= 0.9995) return `>${format.format(0.999)}`;
  return format.format(ratio);
}
