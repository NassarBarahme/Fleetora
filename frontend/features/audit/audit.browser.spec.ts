import { createServer, type Server } from "node:http";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseSelect } from "@/tests/select-option";

// BR-053 / OD-79..OD-81: the read-only platform audit log.
const userId = "10000000-0000-4000-8000-000000000001";
const memberId = "10000000-0000-4000-8000-000000000002";
const companyId = "30000000-0000-4000-8000-000000000001";
const owner = { id: userId, name: "Platform Owner" };
const company = { id: companyId, name: "Al-Quds Express" };
const UUID = /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i;
const basic = { nameAr: "الأساسية", nameEn: "Basic", version: 2 };
const legacy = { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 };
const entries = [
  { at: "2026-12-02T09:15:00.000Z", type: "COMPANY_STATUS", action: "COMPANY_SUSPENDED", actor: owner, company, reason: "Security review", details: { status: { from: "ACTIVE", to: "SUSPENDED" } } },
  { at: "2026-12-02T08:00:00.000Z", type: "PAYMENTS", action: "PAYMENT_RECORDED", actor: owner, company, reason: null, details: { payment: { amount: "150.250", currency: "JOD", note: "Bank transfer" }, period: { from: "2026-12-01", to: "2026-12-31" } } },
  { at: "2026-12-01T10:00:00.000Z", type: "SUBSCRIPTION", action: "PLAN_ASSIGNED", actor: owner, company, reason: "Annual renewal", details: { previousPlan: legacy, plan: basic, period: { from: "2026-12-01", to: "2027-11-30" } } },
  { at: "2026-11-30T12:00:00.000Z", type: "EXCEPTIONS", action: "LIMIT_EXCEPTION_ADDED", actor: owner, company, reason: "Ramadan peak", details: { limit: { key: "maxDrivers", value: 12 }, until: "2027-03-31" } },
  { at: "2026-11-29T12:00:00.000Z", type: "PLANS", action: "PLAN_VERSIONED", actor: owner, company: null, reason: null, details: { plan: basic } },
  { at: "2026-11-28T12:00:00.000Z", type: "TEAM", action: "PLATFORM_STAFF_CHANGED", actor: owner, company: null, reason: null, details: { member: { name: "Rana Staff", email: null }, active: false } },
  { at: "2026-11-01T06:00:00.000Z", type: "TEAM", action: "PLATFORM_BOOTSTRAP_ISSUED", actor: null, company: null, reason: null, details: { member: { name: null, email: "owner@example.invalid" } } },
];
let server: Server, queries: URLSearchParams[], mode: "data" | "empty" | "fail-once" | "slow", total: number, release: (() => void) | undefined;
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    for await (const chunk of req) void chunk;
    const send = (data: unknown) => res.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session") return send({ id: userId, name: "Platform Owner", email: "owner@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null });
    if (url.pathname === "/platform/me") return send({ userId, name: "Platform Owner", email: "owner@example.invalid" });
    if (url.pathname === "/platform/staff") return send({ members: [{ id: userId, name: "Platform Owner", email: "owner@example.invalid", active: true }], invitations: [] });
    if (url.pathname === "/platform/audit/actors")
      return send({ items: [owner, { id: memberId, name: "Rana Staff" }].filter((item) => (!url.searchParams.get("id") || item.id === url.searchParams.get("id")) && item.name.toLowerCase().includes((url.searchParams.get("search") ?? "").toLowerCase())) });
    if (url.pathname === "/platform/companies") return send({ items: [{ ...baseCompany, city: null }], page: 1, pageSize: 20, hasNext: false, total: 1, counts: { ALL: 1, PENDING: 0, ACTIVE: 1, SUSPENDED: 0, REJECTED: 0 } });
    if (url.pathname === `/platform/companies/${companyId}`)
      return send({ company: baseCompany, primaryAdminId: null, admins: [], headquarters: null, statusHistory: [], events: [] });
    if (url.pathname === "/platform/audit") {
      queries.push(url.searchParams);
      if (mode === "slow") await new Promise<void>((resolve) => { release = resolve; });
      if (mode === "fail-once") { mode = "data"; return res.writeHead(503).end(JSON.stringify({ message: "private infrastructure error" })); }
      const items = mode === "empty" ? [] : entries.filter((entry) => !url.searchParams.get("type") || entry.type === url.searchParams.get("type"));
      const page = url.searchParams.get("page");
      return send({ items, page: Number(page), pageSize: 25, total: items.length === entries.length ? total : items.length, hasNext: total > items.length && page === "1" });
    }
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(3101, "127.0.0.1", resolve));
});
const baseCompany = {
  id: companyId, name: "Al-Quds Express", phone: "0599100202", address: "Industrial zone", approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE",
  rejectionReason: null, currency: "ILS", platformPlan: basic, revision: 2, createdAt: "2026-01-16T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z",
};
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
test.beforeEach(async ({ context }) => {
  queries = []; mode = "data"; total = entries.length; release = undefined;
  await context.addCookies([{ name: "fleetora_access", value: "fixture-access", url: "http://localhost:3100", httpOnly: true }]);
});
async function openAudit(page: Page, locale: "en" | "ar" = "en", search = "") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.goto(`/platform/audit${search}`);
  await expect(page.getByRole("heading", { level: 1, name: locale === "ar" ? "سجل التدقيق" : "Audit log" })).toBeVisible();
}
const lastQuery = () => Object.fromEntries(queries.at(-1) ?? []);
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function shot(page: Page, name: string) {
  const root = process.env.FLEETORA_AUDIT_SCREENSHOT_DIR;
  if (!root) return;
  await mkdir(root, { recursive: true });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, `${name}.png`), fullPage: true, animations: "disabled", caret: "initial" });
}
async function visibleTextHasNoIds(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(/OD-\d|[A-Z]{3,}_[A-Z]{3,}|\{"|exceptionId|paymentId/);
}

for (const locale of ["en", "ar"] as const)
  test(`OD-80 lists who, what, when, company and reason, newest first (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAudit(page, locale);
    const ar = locale === "ar";
    const nav = page.getByRole("navigation", { name: ar ? "تنقل المنصة" : "Platform navigation" }).first();
    await expect(nav.getByRole("link")).toHaveText(ar ? ["نظرة عامة", "الشركات", "الباقات", "الفريق", "سجل التدقيق"] : ["Overview", "Companies", "Plans", "Team", "Audit log"]);
    await expect(nav.getByRole("link", { name: ar ? "سجل التدقيق" : "Audit log" })).toHaveAttribute("aria-current", "page");
    const table = page.getByRole("table", { name: ar ? "أحداث السجل" : "Audit events" });
    await expect(table.getByRole("columnheader")).toHaveText(ar ? ["الوقت", "بواسطة", "الإجراء", "الشركة", "السبب", "التفاصيل"] : ["When", "Who", "What", "Company", "Reason", "Details"]);
    const first = table.getByRole("row").nth(1);
    await expect(first).toContainText("02/12/2026");
    await expect(first).toContainText("11:15");
    await expect(first).toContainText("Platform Owner");
    await expect(first).toContainText(ar ? "إيقاف الشركة" : "Suspended the company");
    await expect(first).toContainText("Security review");
    await expect(first.getByRole("link", { name: "Al-Quds Express" })).toHaveAttribute("href", `/platform/companies/${companyId}?tab=history`);
    await expect(table).toContainText(ar ? "تغيير الباقة إلى الأساسية · الإصدار 2" : "Changed the plan to Basic · Version 2");
    await expect(table).toContainText(ar ? "رفع الحد «السائقون» إلى 12" : "Raised the Drivers limit to 12");
    await expect(table).toContainText(ar ? "إيقاف Rana Staff" : "Deactivated Rana Staff");
    const bootstrap = table.getByRole("row").filter({ hasText: ar ? "إصدار دعوة المشرف العام الأول" : "Issued the first Super Admin invitation" });
    await expect(bootstrap).toContainText(ar ? "النظام" : "System");
    await expect(page.getByText(ar ? "عرض 1–7 من 7" : "Showing 1–7 of 7")).toBeVisible();
    expect(lastQuery()).toEqual({ page: "1", pageSize: "25" });
    await visibleTextHasNoIds(page);
    if (ar) await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

test("OD-80 row details show from → to and human-readable fields only", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAudit(page);
  const table = page.getByRole("table", { name: "Audit events" });
  const suspended = table.getByRole("row").filter({ hasText: "Suspended the company" });
  await suspended.getByRole("button", { name: "Show details" }).click();
  const details = page.locator('dl[aria-label="Event details"]:visible');
  await expect(suspended.getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
  await expect(details).toContainText("Active → Suspended");
  await expect(details).toContainText("Security review");
  await expect(details).toContainText("02/12/2026, 11:15");
  const assigned = table.getByRole("row").filter({ hasText: "Changed the plan to" });
  await assigned.getByRole("button", { name: "Show details" }).click();
  await expect(suspended.getByRole("button", { name: "Show details" })).toHaveAttribute("aria-expanded", "false");
  await expect(table).toContainText("Legacy → Basic · Version 2");
  await expect(table).toContainText("01/12/2026 – 30/11/2027");
  await expect(table).toContainText("Annual renewal");
  await visibleTextHasNoIds(page);
  await shot(page, "audit-expanded-en-1440");
});

test("BR-053 filters live in the URL (search stays local), reach the API and survive a reload; clearing resets them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAudit(page);
  await chooseSelect(page.getByRole("combobox", { name: "Action type" }), "PAYMENTS");
  await expect(page).toHaveURL(/type=PAYMENTS/);
  await expect.poll(lastQuery).toMatchObject({ type: "PAYMENTS" });
  await page.getByRole("combobox", { name: "Team member" }).fill("rana");
  await page.getByRole("option", { name: "Rana Staff" }).click();
  await expect(page).toHaveURL(new RegExp(`actor=${memberId}`));
  await page.getByRole("combobox", { name: "Company" }).fill("quds");
  await page.getByRole("option", { name: "Al-Quds Express" }).click();
  await expect(page).toHaveURL(new RegExp(`company=${companyId}`));
  await page.getByRole("textbox", { name: "Date range" }).fill("01/12/2026 - 31/12/2026");
  await expect(page).toHaveURL(/from=2026-12-01&to=2026-12-31|to=2026-12-31/);
  await page.getByRole("searchbox", { name: "Search" }).fill("bank");
  await expect.poll(lastQuery).toEqual({ page: "1", pageSize: "25", search: "bank", actorId: memberId, type: "PAYMENTS", companyId, from: "2026-12-01", to: "2026-12-31" });
  expect(page.url()).not.toContain("search");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Team member" })).toHaveValue("Rana Staff");
  await expect(page.getByRole("combobox", { name: "Company" })).toHaveValue("Al-Quds Express");
  await expect(page.getByRole("combobox", { name: "Action type" })).toContainText("Payments");
  await expect.poll(lastQuery).toEqual({ page: "1", pageSize: "25", actorId: memberId, type: "PAYMENTS", companyId, from: "2026-12-01", to: "2026-12-31" });
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect.poll(lastQuery).toEqual({ page: "1", pageSize: "25" });
  expect(new URL(page.url()).search).toBe("");
});

test("BR-053 server-side pages with total", async ({ page }) => {
  total = 30;
  await openAudit(page);
  await expect(page.getByText("Showing 1–7 of 30")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect.poll(lastQuery).toMatchObject({ page: "2" });
});

test("UI-00 loading, error with retry, and the two empty states", async ({ page }) => {
  mode = "slow";
  await page.context().addCookies([{ name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  await page.goto("/platform/audit");
  await expect(page.getByRole("status").filter({ hasText: "Loading the audit log…" })).toBeVisible();
  await expect.poll(() => Boolean(release)).toBe(true);
  release?.();
  await expect(page.getByRole("table", { name: "Audit events" })).toBeVisible();
  mode = "fail-once";
  await page.reload();
  await expect(page.getByText("The audit log could not be loaded")).toBeVisible();
  await expect(page.getByText("No audit events yet.")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("table", { name: "Audit events" })).toBeVisible();
  mode = "empty";
  for (const locale of ["en", "ar"] as const)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await openAudit(page, locale);
      await expect(page.getByText(locale === "ar" ? "لا توجد أحداث في السجل بعد." : "No audit events yet.")).toBeVisible();
      await shot(page, `audit-empty-none-${locale}-${width}`);
      await openAudit(page, locale, "?type=TEAM");
      await expect(page.getByText(locale === "ar" ? "لا توجد أحداث مطابقة لهذه الفلاتر." : "No events match these filters.")).toBeVisible();
      await shot(page, `audit-empty-filtered-${locale}-${width}`);
    }
});

for (const locale of ["en", "ar"] as const)
  for (const width of [1440, 390])
    test(`UI-00 audit log fits ${width}px in ${locale}; rows become stacked cards at 390px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openAudit(page, locale);
      const ar = locale === "ar";
      expect(await noHorizontalScroll(page)).toBe(true);
      if (width === 390) {
        await expect(page.getByRole("table")).toHaveCount(0);
        const cards = page.getByRole("list", { name: ar ? "أحداث السجل" : "Audit events" }).getByRole("listitem");
        await expect(cards).toHaveCount(entries.length);
        await cards.first().getByRole("button", { name: ar ? "عرض التفاصيل" : "Show details" }).click();
        await expect(cards.first()).toContainText(ar ? "نشطة ← موقوفة" : "Active → Suspended");
        expect(await noHorizontalScroll(page)).toBe(true);
      } else await expect(page.getByRole("table", { name: ar ? "أحداث السجل" : "Audit events" })).toBeVisible();
      await visibleTextHasNoIds(page);
      await shot(page, `audit-${locale}-${width}`);
      if (width === 1440) {
        await page.getByRole("combobox", { name: ar ? "نوع الإجراء" : "Action type" }).click();
        // OD-96 adds the Settings type (amends OD-80).
        await expect(page.getByRole("option")).toHaveCount(9);
        await expect(page.getByRole("option", { name: ar ? "الإعدادات" : "Settings", exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await openAudit(page, locale, `?type=SUBSCRIPTION&company=${companyId}&from=2026-12-01&to=2026-12-31`);
        await expect(page.getByRole("combobox", { name: ar ? "الشركة" : "Company" })).toHaveValue("Al-Quds Express");
        await shot(page, `audit-filtered-${locale}-${width}`);
      }
    });

for (const locale of ["en", "ar"] as const)
  for (const width of [1440, 390])
    test(`OD-81 the Team page links to the audit log filtered to team access (${locale}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.goto("/platform/team");
      const ar = locale === "ar";
      const link = page.getByRole("link", { name: ar ? "عرض في سجل التدقيق" : "View in audit log" });
      await expect(link).toHaveAttribute("href", "/platform/audit?type=TEAM");
      await expect(page.getByText(ar ? "آخر تغييرات الصلاحيات" : "Recent access changes")).toHaveCount(0);
      expect(await noHorizontalScroll(page)).toBe(true);
      await shot(page, `team-link-${locale}-${width}`);
      await link.click();
      await expect(page).toHaveURL(/\/platform\/audit\?type=TEAM$/);
      await expect.poll(lastQuery).toMatchObject({ type: "TEAM" });
      await expect(page.getByRole("combobox", { name: ar ? "نوع الإجراء" : "Action type" })).toContainText(ar ? "وصول الفريق" : "Team access");
    });
