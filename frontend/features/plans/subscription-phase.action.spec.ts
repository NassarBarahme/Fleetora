import { expect, test } from "@playwright/test";
import { planChip } from "./subscription-view";
import { isSubscription } from "./subscription-contract";
import { planDispatch, validPlanData } from "./plan-operations";
import { isGraceSetting } from "./plan-contract";
import { statusTone } from "@/components/ui/status-map";
import { isAuditEntry } from "@/features/audit/audit-contract";
import { AUDIT_TYPE_LABELS, auditSentence } from "@/features/audit/audit-copy";
import { subscriptionBanner } from "@/lib/subscription-copy";
import { translate, type Locale } from "@/lib/i18n";

const today = "2026-12-03";
const t = (locale: Locale) => (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) => translate(locale, key, values);
const current = (phase: "ACTIVE" | "GRACE" | "READ_ONLY", endsOn: string | null, graceEndsOn: string | null = null) =>
  ({ legacy: false, endsOn, phase, graceEndsOn });

test.describe("OD-99 plan chip: GRACE and READ_ONLY replace Ended (amends OD-78)", () => {
  test("Grace with whole days left until grace ends, then read-only", () => {
    expect(planChip(current("GRACE", "2026-12-01", "2026-12-08"), today)).toEqual({ status: "GRACE", daysLeft: 5 });
    expect(planChip(current("GRACE", "2026-11-26", "2026-12-03"), today)).toEqual({ status: "GRACE", daysLeft: 0 });
    expect(planChip(current("READ_ONLY", "2026-11-01", "2026-11-08"), today)).toEqual({ status: "READ_ONLY", daysLeft: 0 });
  });
  test("Active and Ends in N days are unchanged", () => {
    expect(planChip(current("ACTIVE", null), today)).toEqual({ status: "ACTIVE", daysLeft: null });
    expect(planChip(current("ACTIVE", "2026-12-10"), today)).toEqual({ status: "ENDING_SOON", daysLeft: 7 });
    expect(planChip({ ...current("ACTIVE", "2026-12-10"), legacy: true }, today)).toEqual({ status: "ACTIVE", daysLeft: null });
  });
  test("the Subscription tab contract requires the phase", () => {
    const base = {
      companyId: "c", currency: "JOD", today, limits: null, assignments: [], exceptions: [], payments: [],
      current: {
        sequence: 2, planId: "p", versionId: "v", nameAr: "أ", nameEn: "B", version: 1, legacy: false, planStatus: "ACTIVE",
        startsOn: "2026-11-01", endsOn: "2026-12-01", ended: true, phase: "GRACE", graceEndsOn: "2026-12-08", readOnlySince: "2026-12-09",
      },
    };
    expect(isSubscription(base)).toBe(true);
    expect(isSubscription({ ...base, current: { ...base.current, phase: "ENDED" } })).toBe(false);
    expect(isSubscription({ ...base, current: { ...base.current, graceEndsOn: "soon" } })).toBe(false);
  });
});

test("OD-99: READ_ONLY is a danger status and GRACE a warning", () => {
  expect(statusTone("READ_ONLY")).toBe("danger");
  expect(statusTone("GRACE")).toBe("warning");
});

test.describe("OD-96 grace setting operations", () => {
  test("reads and saves only whole days 0–90 with a revision", () => {
    expect(planDispatch({ action: "graceSetting" })).toEqual({ path: "platform/settings", method: "GET" });
    expect(planDispatch({ action: "saveGraceSetting", graceDays: 14, revision: 0 }))
      .toEqual({ path: "platform/settings", method: "PATCH", body: { graceDays: 14, revision: 0 } });
    for (const graceDays of [-1, 91, 1.5, "7", null])
      expect(planDispatch({ action: "saveGraceSetting", graceDays, revision: 1 })).toBeNull();
    expect(planDispatch({ action: "saveGraceSetting", graceDays: 7, revision: -1 })).toBeNull();
    expect(planDispatch({ action: "saveGraceSetting", graceDays: 7, revision: 1, id: "x" })).toBeNull();
    expect(planDispatch({ action: "graceSetting", graceDays: 7 })).toBeNull();
  });
  test("validates the returned setting", () => {
    expect(isGraceSetting({ graceDays: 7, revision: 0 })).toBe(true);
    expect(isGraceSetting({ graceDays: 91, revision: 1 })).toBe(false);
    expect(validPlanData("graceSetting", { graceDays: 7, revision: 0 })).toBe(true);
    expect(validPlanData("saveGraceSetting", { graceDays: 7 })).toBe(false);
  });
});

test("OD-96/OD-80: a grace length change reads under Settings in English and Arabic", () => {
  const entry = {
    at: "2026-12-03T08:00:00.000Z", type: "SETTINGS", action: "GRACE_DAYS_CHANGED",
    actor: { id: "10000000-0000-4000-8000-000000000001", name: "Platform Owner" }, company: null, reason: null,
    details: { graceDays: { from: 7, to: 14 } },
  };
  expect(isAuditEntry(entry)).toBe(true);
  expect(isAuditEntry({ ...entry, details: { graceDays: { from: 7 } } })).toBe(false);
  if (!isAuditEntry(entry)) return;
  expect(auditSentence(entry, false)).toBe("Changed the grace period from 7 to 14 days");
  expect(auditSentence(entry, true)).toBe("تغيير فترة السماح من 7 إلى 14 يومًا");
  expect(auditSentence({ ...entry, details: {} }, false)).toBe("Changed the grace period");
  expect(AUDIT_TYPE_LABELS.SETTINGS).toEqual(["Settings", "الإعدادات"]);
});

test.describe("OD-98 subscription banner copy", () => {
  const grace = { phase: "GRACE" as const, endsOn: "2026-12-01", graceEndsOn: "2026-12-08", readOnlySince: "2026-12-09" };
  const readOnly = { phase: "READ_ONLY" as const, endsOn: "2026-11-01", graceEndsOn: "2026-11-08", readOnlySince: "2026-11-09" };
  test("nothing while ACTIVE or when the session has no phase", () => {
    expect(subscriptionBanner({ phase: "ACTIVE", endsOn: null, graceEndsOn: null, readOnlySince: null }, "COMPANY_ADMIN", "en", t("en"))).toBeNull();
    expect(subscriptionBanner(undefined, "COMPANY_ADMIN", "en", t("en"))).toBeNull();
  });
  test("company users: GRACE warns with the read-only date; READ_ONLY says what works, what is blocked and whom to contact", () => {
    expect(subscriptionBanner(grace, "OPERATIONS", "en", t("en"))).toEqual({
      tone: "warning",
      text: "Your subscription ended on 01/12/2026. Everything still works until 08/12/2026; the company becomes read-only on 09/12/2026. Contact the Fleetora platform team to renew the plan.",
    });
    expect(subscriptionBanner(grace, "COMPANY_ADMIN", "ar", t("ar"))?.text).toBe(
      "انتهى اشتراك شركتك في 01/12/2026. يستمر كل شيء بالعمل حتى 08/12/2026، وتصبح الشركة للقراءة فقط في 09/12/2026. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
    );
    expect(subscriptionBanner(readOnly, "ACCOUNTANT", "en", t("en"))).toEqual({
      tone: "danger",
      text: "Your company is read-only since 09/11/2026. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.",
    });
    expect(subscriptionBanner(readOnly, "COMPANY_ADMIN", "ar", t("ar"))?.text).toBe(
      "شركتك للقراءة فقط منذ 09/11/2026. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة طرود أو تجار أو سائقين أو أعضاء فريق جدد. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
    );
  });
  test("merchant users: no plan details; nothing in GRACE, contact the company in READ_ONLY", () => {
    expect(subscriptionBanner({ phase: "GRACE" }, "MERCHANT", "en", t("en"))).toBeNull();
    expect(subscriptionBanner({ phase: "READ_ONLY" }, "MERCHANT", "en", t("en"))).toEqual({
      tone: "danger",
      text: "The company cannot accept new requests right now. Existing parcels continue — please contact the company.",
    });
    expect(subscriptionBanner({ phase: "READ_ONLY" }, "MERCHANT", "ar", t("ar"))?.text).toBe(
      "لا تستطيع الشركة قبول طلبات جديدة حاليًا. تستمر الطرود الحالية — يرجى التواصل مع الشركة.",
    );
  });
});
