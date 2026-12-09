import { record } from "./platform-contract";

/** Platform dashboard inbox (GET /platform/attention): which companies need the owner, and why. Aggregate facts only (BR-049). */
export const ATTENTION_REASONS = ["READ_ONLY", "GRACE", "PENDING_APPROVAL", "EXPIRING_SOON", "NEAR_LIMIT"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];
export const ATTENTION_LIMIT_KEYS = ["drivers", "staffUsers", "merchants", "parcelsThisMonth"] as const;
export type AttentionLimitKey = (typeof ATTENTION_LIMIT_KEYS)[number];
export type AttentionItem = {
  companyId: string;
  name: string;
  status: string;
  endsOn: string | null;
  reasons: AttentionReason[];
  nearLimit: AttentionLimitKey[];
};
export type Attention = {
  asOf: string;
  expiryDays: number;
  total: number;
  counts: Record<AttentionReason, number>;
  items: AttentionItem[];
};
type Copy = [string, string];
export const attentionReasonCopy: Record<AttentionReason, Copy> = {
  READ_ONLY: ["Read-only: subscription ended", "للقراءة فقط: انتهى الاشتراك"],
  GRACE: ["In grace period", "في فترة السماح"],
  PENDING_APPROVAL: ["Waiting for approval", "بانتظار الموافقة"],
  EXPIRING_SOON: ["Subscription ends soon", "الاشتراك على وشك الانتهاء"],
  NEAR_LIMIT: ["Near a plan limit", "قريبة من حد الباقة"],
};
export const limitKeyCopy: Record<AttentionLimitKey, Copy> = {
  drivers: ["Drivers", "السائقون"],
  staffUsers: ["Staff users", "مستخدمو الفريق"],
  merchants: ["Merchants", "التجار"],
  parcelsThisMonth: ["Parcels this month", "طرود هذا الشهر"],
};

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const same = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).sort().join() === [...keys].sort().join();
const isReason = (value: unknown): value is AttentionReason => ATTENTION_REASONS.some((reason) => reason === value);
const isLimitKey = (value: unknown): value is AttentionLimitKey => ATTENTION_LIMIT_KEYS.some((key) => key === value);

function isItem(value: unknown): value is AttentionItem {
  return record(value) && same(value, ["companyId", "name", "status", "endsOn", "reasons", "nearLimit"]) &&
    typeof value.companyId === "string" && uuid.test(value.companyId) && typeof value.name === "string" && typeof value.status === "string" &&
    (value.endsOn === null || (typeof value.endsOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.endsOn))) &&
    Array.isArray(value.reasons) && value.reasons.length > 0 && value.reasons.every(isReason) &&
    Array.isArray(value.nearLimit) && value.nearLimit.every(isLimitKey);
}

export function isAttention(value: unknown): value is Attention {
  return record(value) && same(value, ["asOf", "expiryDays", "total", "counts", "items"]) &&
    typeof value.asOf === "string" && count(value.expiryDays) && value.expiryDays > 0 && count(value.total) &&
    record(value.counts) && same(value.counts, [...ATTENTION_REASONS]) && ATTENTION_REASONS.every((reason) => count((value.counts as Record<string, unknown>)[reason])) &&
    Array.isArray(value.items) && value.items.every(isItem);
}

/** Row link: the company details page, on the tab that explains the most severe reason. */
export function attentionHref(item: Pick<AttentionItem, "companyId" | "reasons">) {
  const base = `/platform/companies/${item.companyId}`;
  const first = ATTENTION_REASONS.find((reason) => item.reasons.includes(reason));
  if (first === "PENDING_APPROVAL" || first === undefined) return base;
  return first === "NEAR_LIMIT" ? `${base}?tab=usage` : `${base}?tab=subscription`;
}
