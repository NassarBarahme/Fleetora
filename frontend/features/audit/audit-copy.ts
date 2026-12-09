import { companyStatuses } from "@/features/companies/company-copy";
import { LIMIT_LABELS } from "@/features/plans/limit-copy";
import type { AuditEntry, AuditType, PlanLabel } from "./audit-contract";

/**
 * OD-76 / OD-80: the one translator for platform history text, shared by the company History timeline and the
 * platform audit log. Never prints internal keys, identifiers or OD codes.
 */
export type Copy = [string, string];
const pick = (ar: boolean) => ([en, arabic]: Copy) => (ar ? arabic : en);
const arrow = (ar: boolean) => (ar ? "←" : "→");

export const SYSTEM_ACTOR: Copy = ["System", "النظام"];
export const SINCE_REGISTRATION: Copy = ["Active since registration", "نشطة منذ التسجيل"];
export const SYSTEM_PLAN_LINK: Copy = ["Automatically linked to Legacy", "ربط تلقائي بباقة Legacy"];

export function statusText(value: string, ar: boolean): string {
  return pick(ar)(companyStatuses[value] ?? [value, value]);
}
export function statusChange(from: string | null, to: string, ar: boolean): string {
  return from ? `${statusText(from, ar)} ${arrow(ar)} ${statusText(to, ar)}` : statusText(to, ar);
}
export function planName(label: PlanLabel, ar: boolean): string {
  return ar ? label.nameAr : label.nameEn;
}
export function planLabel(label: PlanLabel | null | undefined, ar: boolean): string {
  return label ? `${planName(label, ar)} · ${pick(ar)(["Version", "الإصدار"])} ${label.version}` : "—";
}
export function planChange(from: PlanLabel | null | undefined, to: PlanLabel | null | undefined, ar: boolean): string {
  return from ? `${planName(from, ar)} ${arrow(ar)} ${planLabel(to, ar)}` : planLabel(to, ar);
}
export function limitLabel(key: keyof typeof LIMIT_LABELS, ar: boolean): string {
  return pick(ar)(LIMIT_LABELS[key]);
}
export function limitValue(value: number | null, ar: boolean): string {
  return value === null ? pick(ar)(["Unlimited", "بلا حدود"]) : String(value);
}

export const AUDIT_TYPE_LABELS: Record<AuditType, Copy> = {
  COMPANY_STATUS: ["Company status", "حالة الشركة"],
  COMPANY_SETUP: ["Company setup", "إعداد الشركة"],
  SUBSCRIPTION: ["Plan changes", "تغييرات الباقة"],
  EXCEPTIONS: ["Limit exceptions", "استثناءات الحدود"],
  PAYMENTS: ["Payments", "الدفعات"],
  PLANS: ["Plan catalogue", "كتالوج الباقات"],
  TEAM: ["Team access", "وصول الفريق"],
  SETTINGS: ["Settings", "الإعدادات"],
};

/** One clear sentence for an audit row (Arabic uses verbal nouns, so no actor gender is assumed). */
export function auditSentence(entry: AuditEntry, ar: boolean): string {
  const c = (en: string, arabic: string) => (ar ? arabic : en);
  const d = entry.details;
  const plan = d.plan ? planLabel(d.plan, ar) : null;
  const limit = d.limit ? limitLabel(d.limit.key, ar) : null;
  const money = d.payment ? `${d.payment.amount} ${d.payment.currency}` : null;
  const email = d.member?.email ?? null, name = d.member?.name ?? null;
  switch (entry.action) {
    case "COMPANY_APPROVED": return c("Approved the company", "الموافقة على الشركة");
    case "COMPANY_REJECTED": return c("Rejected the company registration", "رفض تسجيل الشركة");
    case "COMPANY_SUSPENDED": return c("Suspended the company", "إيقاف الشركة");
    case "COMPANY_REACTIVATED": return c("Reactivated the company", "إعادة تفعيل الشركة");
    case "COMPANY_CREATED": return c("Created the company", "إنشاء الشركة");
    case "COMPANY_ADMIN_INVITED": return c("Sent a new admin invitation", "إرسال دعوة جديدة لمدير الشركة");
    case "COMPANY_ADMIN_INVITATION_REVOKED": return c("Revoked the admin invitation", "إلغاء دعوة مدير الشركة");
    case "PLAN_ASSIGNED": return plan ? c(`Changed the plan to ${plan}`, `تغيير الباقة إلى ${plan}`) : c("Changed the plan", "تغيير الباقة");
    case "LIMIT_EXCEPTION_ADDED":
      if (!limit || !d.limit || d.limit.value === undefined) return c("Added a limit exception", "إضافة استثناء لحد");
      return d.limit.value === null
        ? c(`Made the ${limit} limit unlimited`, `جعل الحد «${limit}» بلا حدود`)
        : c(`Raised the ${limit} limit to ${d.limit.value}`, `رفع الحد «${limit}» إلى ${d.limit.value}`);
    case "LIMIT_EXCEPTION_REMOVED": return limit ? c(`Removed the ${limit} limit exception`, `إزالة استثناء الحد «${limit}»`) : c("Removed a limit exception", "إزالة استثناء حد");
    case "PAYMENT_RECORDED": return money ? c(`Recorded a payment of ${money}`, `تسجيل دفعة بقيمة ${money}`) : c("Recorded a payment", "تسجيل دفعة");
    case "PAYMENT_VOIDED": return money ? c(`Voided a payment of ${money}`, `إلغاء دفعة بقيمة ${money}`) : c("Voided a payment", "إلغاء دفعة");
    case "PLAN_CREATED": return plan ? c(`Created the plan ${plan}`, `إنشاء الباقة ${plan}`) : c("Created a plan", "إنشاء باقة");
    case "PLAN_VERSIONED": return plan ? c(`Published ${plan}`, `نشر ${plan}`) : c("Published a new plan version", "نشر إصدار جديد لباقة");
    case "PLAN_ARCHIVED": return plan ? c(`Archived the plan ${plan}`, `أرشفة الباقة ${plan}`) : c("Archived a plan", "أرشفة باقة");
    case "PLATFORM_INVITATION_ISSUED": return email ? c(`Invited ${email} to the platform team`, `دعوة ${email} إلى فريق المنصة`) : c("Invited a team member", "دعوة عضو إلى فريق المنصة");
    case "PLATFORM_BOOTSTRAP_ISSUED": return email ? c(`Issued the first Super Admin invitation to ${email}`, `إصدار دعوة المشرف العام الأول إلى ${email}`) : c("Issued the first Super Admin invitation", "إصدار دعوة المشرف العام الأول");
    case "PLATFORM_INVITATION_ACCEPTED": return c("Joined the platform team", "الانضمام إلى فريق المنصة");
    case "PLATFORM_INVITATION_REVOKED": return email ? c(`Revoked the invitation for ${email}`, `إلغاء دعوة ${email}`) : c("Revoked a team invitation", "إلغاء دعوة فريق");
    case "GRACE_DAYS_CHANGED":
      return d.graceDays
        ? c(`Changed the grace period from ${d.graceDays.from} to ${d.graceDays.to} days`, `تغيير فترة السماح من ${d.graceDays.from} إلى ${d.graceDays.to} يومًا`)
        : c("Changed the grace period", "تغيير فترة السماح");
    case "PLATFORM_STAFF_CHANGED":
      if (d.active === true) return name ? c(`Reactivated ${name}`, `إعادة تفعيل ${name}`) : c("Reactivated a team member", "إعادة تفعيل عضو في الفريق");
      if (d.active === false) return name ? c(`Deactivated ${name}`, `إيقاف ${name}`) : c("Deactivated a team member", "إيقاف عضو في الفريق");
      return c("Changed team access", "تغيير وصول عضو في الفريق");
  }
}
