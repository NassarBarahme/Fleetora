import { record } from "@/features/platform/platform-contract";
import { PLAN_LIMITS, isPlanLimit, type PlanLimit } from "./plan-contract";

/** OD-63: payment currencies; the company currency is only the default. */
export const PAYMENT_CURRENCIES = ["ILS", "USD", "EUR", "JOD"] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];
export const REASON_MAX = 500;
export const NOTE_MAX = 500;
export type Limits = Record<PlanLimit, number | null>;
type VersionLabel = { nameAr: string; nameEn: string; version: number };

export type Subscription = {
  companyId: string;
  currency: string;
  today: string;
  current: {
    sequence: number; planId: string; versionId: string; nameAr: string; nameEn: string; version: number;
    legacy: boolean; planStatus: "ACTIVE" | "ARCHIVED"; startsOn: string; endsOn: string | null; ended: boolean;
    /** OD-95/OD-99: the server-computed subscription phase and its dates. */
    phase: "ACTIVE" | "GRACE" | "READ_ONLY"; graceEndsOn: string | null; readOnlySince: string | null;
  } | null;
  limits: { plan: Limits; effective: Limits } | null;
  assignments: {
    id: string; sequence: number; from: VersionLabel | null; to: VersionLabel | null; startsOn: string; endsOn: string | null;
    reason: string; actorName: string | null; system: boolean; createdAt: string;
  }[];
  exceptions: {
    id: string; limitKey: PlanLimit; value: number | null; reason: string; endsOn: string | null; state: "ACTIVE" | "ENDED" | "REMOVED";
    revision: number; createdByName: string | null; createdAt: string; removedAt: string | null; removedByName: string | null;
  }[];
  payments: {
    id: string; periodFrom: string; periodTo: string; amount: string; currency: PaymentCurrency; note: string | null; revision: number;
    recordedByName: string | null; createdAt: string; voidedAt: string | null; voidedByName: string | null; voidReason: string | null;
  }[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown): value is string => typeof value === "string";
const optionalText = (value: unknown) => value === null || typeof value === "string";
const date = (value: unknown): value is string => text(value) && DATE.test(value);
const optionalDate = (value: unknown) => value === null || date(value);
const positive = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1;
export const isLimitKey = (value: unknown): value is PlanLimit => PLAN_LIMITS.some((limit) => limit === value);
export const isPaymentCurrency = (value: unknown): value is PaymentCurrency => PAYMENT_CURRENCIES.some((currency) => currency === value);
export const minorDigits = (currency: string) => (currency === "JOD" ? 3 : 2);

/** OD-63: a positive decimal string with at most the currency's minor digits. */
export function validPaymentAmount(amount: string, currency: string): boolean {
  if (!isPaymentCurrency(currency)) return false;
  if (!new RegExp(`^(?:0|[1-9][0-9]{0,13})(?:\\.[0-9]{1,${minorDigits(currency)}})?$`).test(amount)) return false;
  return /[1-9]/.test(amount);
}
export function isLimits(value: unknown): value is Limits {
  return record(value) && PLAN_LIMITS.every((limit) => isPlanLimit(value[limit]));
}
/** OD-66: true when an active exception raises this limit above the plan version. */
export function effectiveRaised(limits: { plan: Limits; effective: Limits }, limit: PlanLimit): boolean {
  const plan = limits.plan[limit], effective = limits.effective[limit];
  return plan !== null && (effective === null || effective > plan);
}
const isLabel = (value: unknown) => value === null || (record(value) && text(value.nameAr) && text(value.nameEn) && positive(value.version));

function isCurrent(value: unknown) {
  return value === null || (record(value) && positive(value.sequence) && text(value.planId) && text(value.versionId) && text(value.nameAr) &&
    text(value.nameEn) && positive(value.version) && typeof value.legacy === "boolean" && (value.planStatus === "ACTIVE" || value.planStatus === "ARCHIVED") &&
    date(value.startsOn) && optionalDate(value.endsOn) && typeof value.ended === "boolean" &&
    ["ACTIVE", "GRACE", "READ_ONLY"].includes(String(value.phase)) && optionalDate(value.graceEndsOn) && optionalDate(value.readOnlySince));
}
export function isException(value: unknown): value is Subscription["exceptions"][number] {
  return record(value) && text(value.id) && isLimitKey(value.limitKey) && isPlanLimit(value.value) && text(value.reason) && optionalDate(value.endsOn) &&
    (value.state === "ACTIVE" || value.state === "ENDED" || value.state === "REMOVED") && positive(value.revision) &&
    optionalText(value.createdByName) && text(value.createdAt) && optionalText(value.removedAt) && optionalText(value.removedByName);
}
export function isPayment(value: unknown): value is Subscription["payments"][number] {
  return record(value) && text(value.id) && date(value.periodFrom) && date(value.periodTo) && isPaymentCurrency(value.currency) &&
    text(value.amount) && validPaymentAmount(value.amount, value.currency) && optionalText(value.note) && positive(value.revision) &&
    optionalText(value.recordedByName) && text(value.createdAt) && optionalText(value.voidedAt) && optionalText(value.voidedByName) && optionalText(value.voidReason);
}
function isAssignment(value: unknown) {
  return record(value) && text(value.id) && positive(value.sequence) && isLabel(value.from) && isLabel(value.to) && date(value.startsOn) &&
    optionalDate(value.endsOn) && text(value.reason) && optionalText(value.actorName) && typeof value.system === "boolean" && text(value.createdAt);
}
export function isSubscription(value: unknown): value is Subscription {
  return record(value) && text(value.companyId) && text(value.currency) && date(value.today) && isCurrent(value.current) &&
    (value.limits === null || (record(value.limits) && isLimits(value.limits.plan) && isLimits(value.limits.effective))) &&
    Array.isArray(value.assignments) && value.assignments.every(isAssignment) &&
    Array.isArray(value.exceptions) && value.exceptions.every(isException) &&
    Array.isArray(value.payments) && value.payments.every(isPayment);
}
