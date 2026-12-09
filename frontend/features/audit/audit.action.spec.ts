import { expect, test } from "@playwright/test";
import { AUDIT_ACTIONS, auditExportQuery, auditQuery, isAuditActors, isAuditExport, isAuditPage, type AuditAction, type AuditEntry } from "./audit-contract";
import { AUDIT_TYPE_LABELS, auditSentence, planChange, planLabel, statusChange, SYSTEM_PLAN_LINK, SINCE_REGISTRATION } from "./audit-copy";

const owner = { id: "10000000-0000-4000-8000-000000000001", name: "Platform Owner" };
const company = { id: "30000000-0000-4000-8000-000000000001", name: "Al-Quds Express" };
const basic = { nameAr: "الأساسية", nameEn: "Basic", version: 2 };
const legacy = { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 };
const entry = (action: AuditAction, details: AuditEntry["details"] = {}, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  at: "2026-12-02T08:00:00.000Z", type: "COMPANY_STATUS", action, actor: owner, company, reason: null, details, ...extra,
});

test.describe("OD-80 one shared translator: audit sentences in English and Arabic", () => {
  const cases: [AuditEntry, string, string][] = [
    [entry("COMPANY_APPROVED", { status: { from: "PENDING", to: "ACTIVE" } }), "Approved the company", "الموافقة على الشركة"],
    [entry("COMPANY_REJECTED"), "Rejected the company registration", "رفض تسجيل الشركة"],
    [entry("COMPANY_SUSPENDED"), "Suspended the company", "إيقاف الشركة"],
    [entry("COMPANY_REACTIVATED"), "Reactivated the company", "إعادة تفعيل الشركة"],
    [entry("COMPANY_CREATED"), "Created the company", "إنشاء الشركة"],
    [entry("COMPANY_ADMIN_INVITED"), "Sent a new admin invitation", "إرسال دعوة جديدة لمدير الشركة"],
    [entry("COMPANY_ADMIN_INVITATION_REVOKED"), "Revoked the admin invitation", "إلغاء دعوة مدير الشركة"],
    [entry("PLAN_ASSIGNED", { previousPlan: legacy, plan: basic }), "Changed the plan to Basic · Version 2", "تغيير الباقة إلى الأساسية · الإصدار 2"],
    [entry("LIMIT_EXCEPTION_ADDED", { limit: { key: "maxDrivers", value: 12 } }), "Raised the Drivers limit to 12", "رفع الحد «السائقون» إلى 12"],
    [entry("LIMIT_EXCEPTION_ADDED", { limit: { key: "maxMerchants", value: null } }), "Made the Merchants limit unlimited", "جعل الحد «التجار» بلا حدود"],
    [entry("LIMIT_EXCEPTION_REMOVED", { limit: { key: "maxDrivers" } }), "Removed the Drivers limit exception", "إزالة استثناء الحد «السائقون»"],
    [entry("PAYMENT_RECORDED", { payment: { amount: "150.250", currency: "JOD", note: null } }), "Recorded a payment of 150.250 JOD", "تسجيل دفعة بقيمة 150.250 JOD"],
    [entry("PAYMENT_VOIDED", { payment: { amount: "150.250", currency: "JOD", note: null } }), "Voided a payment of 150.250 JOD", "إلغاء دفعة بقيمة 150.250 JOD"],
    [entry("PLAN_CREATED", { plan: basic }, { company: null }), "Created the plan Basic · Version 2", "إنشاء الباقة الأساسية · الإصدار 2"],
    [entry("PLAN_VERSIONED", { plan: basic }, { company: null }), "Published Basic · Version 2", "نشر الأساسية · الإصدار 2"],
    [entry("PLAN_ARCHIVED", { plan: basic }, { company: null }), "Archived the plan Basic · Version 2", "أرشفة الباقة الأساسية · الإصدار 2"],
    [entry("PLATFORM_INVITATION_ISSUED", { member: { name: null, email: "rana@example.invalid" } }), "Invited rana@example.invalid to the platform team", "دعوة rana@example.invalid إلى فريق المنصة"],
    [entry("PLATFORM_BOOTSTRAP_ISSUED", { member: { name: null, email: "owner@example.invalid" } }, { actor: null }), "Issued the first Super Admin invitation to owner@example.invalid", "إصدار دعوة المشرف العام الأول إلى owner@example.invalid"],
    [entry("PLATFORM_INVITATION_ACCEPTED", { member: { name: "Rana", email: null } }), "Joined the platform team", "الانضمام إلى فريق المنصة"],
    [entry("PLATFORM_INVITATION_REVOKED", { member: { name: null, email: "x@example.invalid" } }), "Revoked the invitation for x@example.invalid", "إلغاء دعوة x@example.invalid"],
    [entry("PLATFORM_STAFF_CHANGED", { member: { name: "Rana", email: null }, active: false }), "Deactivated Rana", "إيقاف Rana"],
    [entry("PLATFORM_STAFF_CHANGED", { member: { name: "Rana", email: null }, active: true }), "Reactivated Rana", "إعادة تفعيل Rana"],
    [entry("GRACE_DAYS_CHANGED", { graceDays: { from: 7, to: 14 } }, { type: "SETTINGS", company: null }), "Changed the grace period from 7 to 14 days", "تغيير فترة السماح من 7 إلى 14 يومًا"],
  ];
  test("covers every action with a plain sentence and no internal keys", () => {
    expect(new Set(cases.map(([item]) => item.action))).toEqual(new Set(AUDIT_ACTIONS));
    for (const [item, en, ar] of cases) {
      expect(auditSentence(item, false)).toBe(en);
      expect(auditSentence(item, true)).toBe(ar);
      expect(`${en} ${ar}`).not.toMatch(/[A-Z]{2,}_[A-Z]|OD-\d|[a-f\d]{8}-[a-f\d]{4}/);
    }
  });
  test("falls back to a generic sentence when sparse history lacks a value", () => {
    expect(auditSentence(entry("PAYMENT_VOIDED"), false)).toBe("Voided a payment");
    expect(auditSentence(entry("LIMIT_EXCEPTION_ADDED", { limit: { key: "maxDrivers" } }), true)).toBe("إضافة استثناء لحد");
    expect(auditSentence(entry("PLATFORM_INVITATION_ISSUED", { member: { name: null, email: null } }), false)).toBe("Invited a team member");
  });
  test("labels every filter type", () => {
    for (const [en, ar] of Object.values(AUDIT_TYPE_LABELS)) expect(en && ar).toBeTruthy();
  });
});

test("the company History wording comes from the same translator and is unchanged", () => {
  expect(statusChange("PENDING", "ACTIVE", false)).toBe("Pending approval → Active");
  expect(statusChange("PENDING", "ACTIVE", true)).toBe("بانتظار الموافقة ← نشطة");
  expect(statusChange(null, "PENDING", false)).toBe("Pending approval");
  expect(planChange(legacy, basic, false)).toBe("Legacy → Basic · Version 2");
  expect(planChange(null, legacy, true)).toBe("الباقة القديمة · الإصدار 1");
  expect(planLabel(null, false)).toBe("—");
  expect(SYSTEM_PLAN_LINK).toEqual(["Automatically linked to Legacy", "ربط تلقائي بباقة Legacy"]);
  expect(SINCE_REGISTRATION).toEqual(["Active since registration", "نشطة منذ التسجيل"]);
});

test.describe("BR-053 audit response contract rejects anything raw", () => {
  const page = (items: unknown[]) => ({ items, page: 1, pageSize: 25, total: items.length, hasNext: false });
  test("accepts typed entries", () => {
    expect(isAuditPage(page([entry("PLAN_ASSIGNED", { previousPlan: legacy, plan: basic, period: { from: "2026-12-01", to: null } }, { reason: "Annual" })]))).toBe(true);
    expect(isAuditPage(page([entry("PLATFORM_BOOTSTRAP_ISSUED", { member: { name: null, email: "a@b.c" } }, { actor: null, company: null })]))).toBe(true);
  });
  test("rejects raw details, unknown keys, unknown actions and non-id references", () => {
    expect(isAuditPage(page([{ ...entry("COMPANY_APPROVED"), details: { exceptionId: "x" } }]))).toBe(false);
    expect(isAuditPage(page([{ ...entry("COMPANY_APPROVED"), subjectId: owner.id }]))).toBe(false);
    expect(isAuditPage(page([{ ...entry("COMPANY_APPROVED"), action: "COMPANY_PROFILE_CHANGED" }]))).toBe(false);
    expect(isAuditPage(page([{ ...entry("COMPANY_APPROVED"), company: { id: "acme", name: "Acme" } }]))).toBe(false);
    expect(isAuditPage(page([{ ...entry("COMPANY_APPROVED"), details: { status: { from: "PENDING", to: "ACTIVE", raw: 1 } } }]))).toBe(false);
  });
  test("actor picker options need a real id and name", () => {
    expect(isAuditActors({ items: [owner] })).toBe(true);
    expect(isAuditActors({ items: [{ id: "owner", name: "Owner" }] })).toBe(false);
  });
});

const id = "30000000-0000-4000-8000-000000000009";
test.describe("FR-PL-04 audit export request and response", () => {
  test("the export carries exactly the list filters and never paging", () => {
    expect(auditExportQuery({ action: "auditExport", userId: "u" })).toBe("");
    const query = new URLSearchParams(auditExportQuery({ action: "auditExport", userId: "u", actorId: owner.id, companyId: id, type: "PAYMENTS", from: "2026-12-01", to: "2026-12-31", search: " قدس " }) ?? "");
    expect(Object.fromEntries(query)).toEqual({ actorId: owner.id, companyId: id, type: "PAYMENTS", from: "2026-12-01", to: "2026-12-31", search: "قدس" });
    expect(auditExportQuery({ action: "auditExport", userId: "u", page: 2 })).toBeNull();
    expect(auditExportQuery({ action: "auditExport", userId: "u", pageSize: 100 })).toBeNull();
    expect(auditExportQuery({ action: "auditExport", userId: "u", limit: 5 })).toBeNull();
  });
  test("rejects the same invalid filters as the list", () => {
    for (const bad of [{ actorId: "owner" }, { companyId: "1" }, { type: "PROFILE" }, { from: "2026-02-30" }, { from: "2026-12-31", to: "2026-12-01" }, { search: "x".repeat(101) }])
      expect(auditExportQuery({ action: "auditExport", userId: "u", ...bad })).toBeNull();
  });
  test("the list query is unchanged and still pages", () => {
    expect(auditQuery({ action: "audit", userId: "u" })).toBe("page=1&pageSize=25");
    expect(auditQuery({ action: "audit", userId: "u", page: 2, pageSize: 50, companyId: id })).toBe(`page=2&pageSize=50&companyId=${id}`);
  });
  test("accepts only a CSV file with counts", () => {
    const ok = { filename: "fleetora-audit-log.csv", csv: "\uFEFFWhen\r\n", rowCount: 0, total: 0, truncated: false };
    expect(isAuditExport(ok)).toBe(true);
    expect(isAuditExport({ ...ok, filename: "../x.csv" })).toBe(false);
    expect(isAuditExport({ ...ok, filename: "audit.html" })).toBe(false);
    expect(isAuditExport({ ...ok, csv: 5 })).toBe(false);
    expect(isAuditExport({ ...ok, rowCount: -1 })).toBe(false);
    expect(isAuditExport({ ...ok, truncated: "no" })).toBe(false);
    expect(isAuditExport({ ...ok, extra: 1 })).toBe(false);
    expect(isAuditExport(null)).toBe(false);
  });
});
