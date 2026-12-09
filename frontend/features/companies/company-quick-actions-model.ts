import type { Subscription } from "@/features/plans/subscription-contract";

type Copy = [string, string];
type Current = NonNullable<Subscription["current"]>;

/** Companies list row actions; each reuses an existing subscription endpoint (OD-62..OD-68). */
export const QUICK_ACTIONS = ["extend", "payment", "plan"] as const;
export type QuickAction = (typeof QUICK_ACTIONS)[number];
export const quickActionCopy: Record<QuickAction, { label: Copy; title: Copy; description: Copy }> = {
  extend: {
    label: ["Extend subscription", "تمديد الاشتراك"],
    title: ["Extend subscription", "تمديد الاشتراك"],
    description: ["Keeps the same plan and moves its end date later. The plan's current version applies from today.", "تبقى الباقة نفسها مع تأخير تاريخ انتهائها. يسري الإصدار الحالي للباقة من اليوم."],
  },
  payment: {
    label: ["Record payment", "تسجيل دفعة"],
    title: ["Record payment", "تسجيل دفعة"],
    description: ["A record of a payment received outside Fleetora. No invoice is created.", "سجلّ لدفعة مستلمة خارج Fleetora. لا تُنشأ فاتورة."],
  },
  plan: {
    label: ["Change plan", "تغيير الباقة"],
    title: ["Change plan", "تغيير الباقة"],
    description: ["The plan's current version starts today. The change is kept in the company History.", "يبدأ الإصدار الحالي للباقة اليوم. يُحفظ التغيير في سجل الشركة."],
  },
};

export type ExtendBlock = "legacy" | "archived" | "no-end";
/** Why this subscription cannot be extended here; null when it can. */
export function extendBlocked(current: Current): ExtendBlock | null {
  if (current.legacy) return "legacy";
  if (current.planStatus === "ARCHIVED") return "archived";
  return current.endsOn === null ? "no-end" : null;
}
export const extendBlockCopy: Record<ExtendBlock, Copy> = {
  legacy: ["Legacy has no end date, so there is nothing to extend.", "الباقة القديمة بلا تاريخ انتهاء فلا يوجد ما يُمدَّد."],
  archived: ["This plan is archived. Use Change plan to move the company to an active plan.", "هذه الباقة مؤرشفة. استخدم تغيير الباقة لنقل الشركة إلى باقة نشطة."],
  "no-end": ["This subscription has no end date, so there is nothing to extend.", "لا يوجد تاريخ انتهاء لهذا الاشتراك فلا يوجد ما يُمدَّد."],
};

export type ExtendCheck = "ok" | "missing" | "past" | "not-later";
/** The new end date must be today or later and later than the current end date. */
export function extendCheck(current: Current, today: string, endsOn: string): ExtendCheck {
  if (!endsOn) return "missing";
  if (endsOn < today) return "past";
  return current.endsOn !== null && endsOn <= current.endsOn ? "not-later" : "ok";
}
export const extendCheckCopy: Record<Exclude<ExtendCheck, "ok">, Copy> = {
  missing: ["Choose the new end date.", "اختر تاريخ الانتهاء الجديد."],
  past: ["The end date must be today or later.", "يجب أن يكون تاريخ الانتهاء اليوم أو بعده."],
  "not-later": ["The new end date must be later than the current one.", "يجب أن يكون تاريخ الانتهاء الجديد بعد الحالي."],
};

/** The existing assign-plan operation: the same plan, a later end date, the sequence the owner saw. */
export function extendBody(current: Current, endsOn: string, reason: string) {
  return { action: "assignPlan", planId: current.planId, endsOn, reason: reason.trim(), expectedSequence: current.sequence } as const;
}
