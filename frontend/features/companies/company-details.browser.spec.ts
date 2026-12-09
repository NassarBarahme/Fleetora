import { createServer, type Server } from "node:http";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// OD-69..OD-77: platform company details (header, summary, tabs) and the companies list pattern.
const userId = "10000000-0000-4000-8000-000000000001";
const companyId = "30000000-0000-4000-8000-000000000001";
const planId = "20000000-0000-4000-8000-000000000001";
const baseCompany = {
  id: companyId, name: "Al-Quds Express", phone: "0599100202", address: "Industrial zone, building 4", approvalStatus: "ACTIVE", suspended: false,
  status: "ACTIVE", rejectionReason: null as string | null, currency: "ILS", platformPlan: { nameAr: "الأساسية", nameEn: "Basic", version: 2 },
  revision: 2, createdAt: "2026-01-16T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z",
};
const others = [
  { ...baseCompany, id: "30000000-0000-4000-8000-000000000002", name: "شركة نابلس للتوصيل السريع والشحن", status: "SUSPENDED", suspended: true, createdAt: "2026-08-14T09:00:00Z" },
  { ...baseCompany, id: "30000000-0000-4000-8000-000000000003", name: "Hebron Logistics", status: "PENDING", approvalStatus: "PENDING", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, createdAt: "2026-11-30T09:00:00Z" },
];
const usage = {
  companyId, month: { month: "2026-12", from: "2026-11-30T22:00:00Z", to: "2026-12-31T22:00:00Z" },
  items: [
    { key: "drivers", limitKey: "maxDrivers", used: 12, limit: 12, level: "AT_LIMIT" },
    { key: "staffUsers", limitKey: "maxStaffUsers", used: 1, limit: 3, level: "OK" },
    { key: "merchants", limitKey: "maxMerchants", used: 40, limit: null, level: "UNLIMITED" },
    { key: "parcelsThisMonth", limitKey: "maxParcelsPerMonth", used: 850, limit: 1000, level: "NEAR" },
  ],
};
let server: Server, company: typeof baseCompany, history: Record<string, unknown>[], writes: { path: string; body: Record<string, unknown> }[], listQueries: URLSearchParams[];
// OD-95/OD-99: subscription phase per company and the Subscription tab chip state.
let phases: Record<string, string>, current: { endsOn: string | null; ended: boolean; phase: string; graceEndsOn: string | null; readOnlySince: string | null };
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = (data: unknown) => res.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session") return send({ id: userId, name: "Platform Owner", email: "owner@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null });
    if (url.pathname === "/platform/me") return send({ userId, name: "Platform Owner", email: "owner@example.invalid" });
    if (url.pathname === "/platform/plans") return send({ items: [{ id: planId, status: "ACTIVE", legacy: false, revision: 1, versionId: "v", version: 2, nameAr: "الأساسية", nameEn: "Basic", descriptionAr: null, descriptionEn: null, maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000, createdAt: "2026-11-20T08:00:00Z", updatedAt: "2026-11-20T08:00:00Z" }] });
    if (url.pathname === `/platform/plans/${planId}`) return send({ plan: { id: planId, status: "ACTIVE", legacy: false, revision: 1, versionId: "v", version: 2, nameAr: "الأساسية", nameEn: "Basic", descriptionAr: null, descriptionEn: null, maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000, createdAt: "2026-11-20T08:00:00Z", updatedAt: "2026-11-20T08:00:00Z" }, versions: [] });
    if (url.pathname === "/platform/companies" && req.method === "GET") {
      listQueries.push(url.searchParams);
      const all = [{ ...company, city: "Ramallah" }, ...others.map((other) => ({ ...other, city: null }))];
      const status = url.searchParams.get("status");
      const items = all.filter((item) => (!status || item.status === status) && (!url.searchParams.get("planId") || item.platformPlan.nameEn === "Basic"))
        .map((item) => ({ ...item, subscriptionPhase: phases[item.id] ?? "ACTIVE" }));
      return send({ items, page: 1, pageSize: 25, hasNext: false, total: items.length, counts: { ALL: 3, PENDING: 1, ACTIVE: 1, SUSPENDED: 1, REJECTED: 0 } });
    }
    if (url.pathname === `/platform/companies/${companyId}/usage`) return send(usage);
    if (url.pathname === `/platform/companies/${companyId}/subscription`) return send({
      companyId, currency: "ILS", today: "2026-12-02",
      current: { sequence: 2, planId, versionId: "v", nameAr: "الأساسية", nameEn: "Basic", version: 2, legacy: false, planStatus: "ACTIVE", startsOn: "2026-12-01", ...current },
      limits: { plan: { maxDrivers: 10, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 }, effective: { maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 } },
      assignments: [{ id: "a2", sequence: 2, from: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, to: { nameAr: "الأساسية", nameEn: "Basic", version: 2 }, startsOn: "2026-12-01", endsOn: "2027-11-30", reason: "Annual plan", actorName: "Platform Owner", system: false, createdAt: "2026-12-01T08:00:00Z" },
        { id: "a1", sequence: 1, from: null, to: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, startsOn: "2026-01-16", endsOn: null, reason: "Initial plan link (OD-57)", actorName: null, system: true, createdAt: "2026-01-16T08:00:00Z" }],
      exceptions: [{ id: "40000000-0000-4000-8000-000000000001", limitKey: "maxDrivers", value: 12, reason: "Ramadan peak", endsOn: "2027-03-31", state: "ACTIVE", revision: 1, createdByName: "Platform Owner", createdAt: "2026-12-01T08:00:00Z", removedAt: null, removedByName: null }],
      payments: [],
    });
    if (url.pathname === `/platform/companies/${companyId}/transitions`) {
      writes.push({ path: url.pathname, body });
      const from = company.status;
      company = { ...company, revision: company.revision + 1, suspended: body.action === "suspend" ? true : body.action === "reactivate" ? false : company.suspended,
        approvalStatus: body.action === "approve" ? "ACTIVE" : body.action === "reject" ? "REJECTED" : company.approvalStatus };
      company.status = company.suspended ? "SUSPENDED" : company.approvalStatus;
      history = [{ id: `e${history.length + 1}`, action: `COMPANY_${String(body.action).toUpperCase()}`, from, to: company.status, reason: body.reason ?? null, actorName: "Platform Owner", at: "2026-12-02T09:00:00Z" }, ...history];
      return send({ company });
    }
    if (url.pathname === `/platform/companies/${companyId}`)
      return send({
        company: { ...company, subscriptionPhase: phases[companyId] ?? "ACTIVE" }, primaryAdminId: "u-admin", admins: [{ id: "u-admin", name: "Samer Haddad", email: "samer@example.invalid", active: true, verified: true }],
        headquarters: { locality: "Ramallah", street: "Al-Irsal street", landmark: "Near the clock tower" }, statusHistory: history, events: [],
      });
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
test.beforeEach(async ({ context }) => {
  company = { ...baseCompany }; writes = []; listQueries = [];
  phases = {};
  current = { endsOn: "2027-11-30", ended: false, phase: "ACTIVE", graceEndsOn: null, readOnlySince: null };
  history = [
    { id: "e2", action: "COMPANY_APPROVED", from: "PENDING", to: "ACTIVE", reason: null, actorName: "Platform Owner", at: "2026-01-17T10:00:00Z" },
    { id: "e1", action: "COMPANY_REGISTRATION_REQUESTED", from: null, to: "PENDING", reason: null, actorName: "Samer Haddad", at: "2026-01-16T08:00:00Z" },
  ];
  await context.addCookies([{ name: "fleetora_access", value: "fixture-access", url: "http://localhost:3100", httpOnly: true }]);
});
async function openDetails(page: Page, locale: "en" | "ar" = "en", tab = "") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.goto(`/platform/companies/${companyId}${tab ? `?tab=${tab}` : ""}`);
  await expect(page.getByRole("heading", { level: 1, name: "Al-Quds Express" })).toBeVisible();
}
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const amber = (page: Page) => page.locator("main .bg-action-background:visible");
async function shot(page: Page, name: string) {
  const root = process.env.FLEETORA_D2_SCREENSHOT_ROOT, stage = process.env.FLEETORA_D2_SCREENSHOT_STAGE;
  if (!root || !["before", "after"].includes(stage ?? "")) return;
  await mkdir(path.join(root, stage!), { recursive: true });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, stage!, `${name}.png`), fullPage: true, animations: "disabled", caret: "initial" });
}

test("OD-74 header: breadcrumb, name, status, plan and one amber primary per status", async ({ page }) => {
  await openDetails(page);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Companies");
  const header = page.getByRole("region", { name: "Company summary" });
  await expect(header).toContainText("Active");
  await expect(header).toContainText("Basic · Version 2");
  await expect(amber(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Change plan", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Al-Quds Express" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Suspend company"]);
  await page.keyboard.press("Escape");
  for (const [status, primary, menu] of [["PENDING", "Approve company", ["Reject company", "Change plan"]], ["SUSPENDED", "Reactivate company", ["Change plan"]], ["REJECTED", null, ["Change plan"]]] as const) {
    company = { ...baseCompany, status, suspended: status === "SUSPENDED", approvalStatus: status === "SUSPENDED" ? "ACTIVE" : status };
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(amber(page)).toHaveCount(primary ? 1 : 0);
    if (primary) await expect(amber(page)).toHaveText(primary);
    await page.getByRole("button", { name: "More actions for Al-Quds Express" }).click();
    await expect(page.getByRole("menuitem")).toHaveText([...menu]);
    await page.keyboard.press("Escape");
  }
});

test("OD-69..OD-73 summary cards and usage meters show counts, limits and status text, never colour alone", async ({ page }) => {
  await openDetails(page);
  const summary = page.getByRole("region", { name: "Key facts" });
  await expect(summary.getByLabel("Usage")).toContainText("At or over limit");
  await expect(summary.getByLabel("Registered")).toContainText("16/01/2026");
  await page.getByRole("tab", { name: "Usage" }).click();
  await expect(page).toHaveURL(/tab=usage/);
  const meters = page.getByRole("meter");
  await expect(meters).toHaveCount(3); // unlimited merchants show no bar
  await expect(page.getByRole("tabpanel")).toContainText("12 / 12");
  await expect(page.getByRole("tabpanel")).toContainText("At or over limit");
  await expect(page.getByRole("tabpanel")).toContainText("Near limit");
  await expect(page.getByRole("tabpanel")).toContainText("Unlimited");
  await expect(page.getByRole("tabpanel")).toContainText("01/12/2026 – 31/12/2026");
});

test("OD-76 History tab: one timeline of status and plan changes with a filter and labelled fields; no internal codes", async ({ page }) => {
  await openDetails(page, "en", "history");
  const timeline = page.getByRole("list", { name: "Company history" });
  await expect(timeline.getByRole("listitem")).toHaveCount(4);
  const newest = timeline.getByRole("listitem").first();
  await expect(newest).toContainText("Legacy → Basic · Version 2");
  for (const label of ["Change", "Period", "Reason", "By", "Date"]) await expect(newest.getByRole("term").filter({ hasText: label })).toHaveCount(1);
  await expect(newest).toContainText("01/12/2026 – 30/11/2027");
  await expect(timeline).toContainText("Pending approval → Active");
  await expect(timeline).toContainText("Automatically linked to Legacy");
  await expect(page.locator("main")).not.toContainText(/OD-d/);
  const filter = page.getByRole("group", { name: "Show" });
  await filter.getByRole("button", { name: "Status" }).click();
  await expect(timeline.getByRole("listitem")).toHaveCount(2);
  await filter.getByRole("button", { name: "Plan" }).click();
  await expect(timeline.getByRole("listitem")).toHaveCount(2);
  await expect(timeline).not.toContainText("Pending approval → Active");
  await page.context().addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
  await page.reload();
  await expect(page.getByRole("list", { name: "سجل الشركة" })).toContainText("ربط تلقائي بباقة Legacy");
  history = [{ id: "since-registration", action: "SINCE_REGISTRATION", from: null, to: "ACTIVE", reason: null, actorName: null, at: "2025-05-10T07:00:00Z" }];
  await page.context().addCookies([{ name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  await page.reload();
  await expect(page.getByRole("list", { name: "Company history" })).toContainText("Active since registration");
});

test("OD-74 suspend from the menu requires a reason, confirms, shows a toast and a new history entry", async ({ page }) => {
  await openDetails(page);
  await page.getByRole("button", { name: "More actions for Al-Quds Express" }).click();
  await page.getByRole("menuitem", { name: "Suspend company" }).click();
  const dialog = page.getByRole("dialog", { name: "Suspend company" });
  // The button stays disabled until the exact company name is typed (trimmed, case-sensitive).
  await expect(dialog.getByRole("button", { name: "Confirm suspend" })).toBeDisabled();
  await dialog.getByLabel("Type the company name to confirm").fill("al-quds express");
  await expect(dialog.getByRole("button", { name: "Confirm suspend" })).toBeDisabled();
  await dialog.getByLabel("Type the company name to confirm").fill(" Al-Quds Express ");
  await dialog.getByRole("button", { name: "Confirm suspend" }).click();
  expect(writes).toEqual([]);
  await dialog.getByLabel("Reason").fill("Security review");
  await dialog.getByRole("button", { name: "Confirm suspend" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company suspended." })).toBeVisible();
  expect(writes[0].body).toMatchObject({ action: "suspend", reason: "Security review", revision: 2 });
  await expect(page.getByRole("region", { name: "Company summary" })).toContainText("Suspended");
  await expect(amber(page)).toHaveText("Reactivate company");
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByRole("list", { name: "Company history" }).getByRole("listitem").first()).toContainText("Security review");
});

test("OD-74 header Change plan opens the subscription plan dialog", async ({ page }) => {
  await openDetails(page);
  await page.getByRole("button", { name: "Change plan", exact: true }).click();
  await expect(page).toHaveURL(/tab=subscription/);
  await expect(page.getByRole("dialog", { name: "Change plan" })).toBeVisible();
});

test("OD-75 list: status tabs with server counts, plan filter in the URL, total, whole-row open", async ({ page }) => {
  await page.goto("/platform/companies");
  const tabs = page.getByRole("navigation", { name: "Company status" });
  await expect(tabs.getByRole("button")).toHaveText(["All3", "Pending approval1", "Active1", "Suspended1", "Rejected0"]);
  await expect(page.getByText("Showing 1–3 of 3")).toBeVisible();
  const table = page.getByRole("region", { name: "Companies" });
  await expect(table.getByRole("columnheader")).toHaveText(["Company", "City", "Status", "Plan", "Created"]);
  await tabs.getByRole("button", { name: /Suspended/ }).click();
  await expect(page).toHaveURL(/status=SUSPENDED/);
  await expect.poll(() => listQueries.at(-1)?.get("status")).toBe("SUSPENDED");
  await tabs.getByRole("button", { name: /All/ }).click();
  await page.getByRole("combobox", { name: "Plan" }).fill("bas");
  await page.getByRole("option", { name: /Basic/ }).click();
  await expect(page).toHaveURL(new RegExp(`plan=${planId}`));
  await expect.poll(() => listQueries.at(-1)?.get("planId")).toBe(planId);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).not.toHaveURL(/plan=/);
  await page.getByRole("row", { name: /Hebron Logistics/ }).getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(/\/platform\/companies\/30000000-0000-4000-8000-000000000003$/);
});

for (const locale of ["en", "ar"] as const)
  for (const width of [1440, 390])
    test(`UI-00 list and every details tab fit ${width}px in ${locale}`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/platform/companies");
      await expect(page.getByRole("link", { name: "Al-Quds Express" })).toBeVisible();
      expect(await noHorizontalScroll(page)).toBe(true);
      await shot(page, `list-${locale}-${width}`);
      for (const tab of ["overview", "usage", "subscription", "history"]) {
        await openDetails(page, locale, tab);
        await expect(page.getByRole("tabpanel")).toBeVisible();
        if (locale === "ar") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
        expect(await noHorizontalScroll(page)).toBe(true);
        await shot(page, `details-${tab}-${locale}-${width}`);
      }
    });

for (const locale of ["en", "ar"] as const)
  test(`OD-99 list and details show GRACE (warning) and READ_ONLY (danger) subscription badges; ACTIVE adds none (${locale})`, async ({ page, context }) => {
    const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    phases = { [companyId]: "READ_ONLY", [others[0].id]: "GRACE" };
    await page.goto("/platform/companies");
    const table = page.getByRole("region", { name: c("Companies", "الشركات") });
    const readOnly = table.getByRole("row", { name: /Al-Quds Express/ }).getByText(c("Read-only", "للقراءة فقط"), { exact: true });
    await expect(readOnly).toBeVisible();
    await expect(readOnly).toHaveClass(/text-danger-foreground/);
    const grace = table.getByRole("row", { name: /شركة نابلس/ }).getByText(c("Grace period", "فترة سماح"), { exact: true });
    await expect(grace).toBeVisible();
    await expect(grace).toHaveClass(/text-warning/);
    await expect(table.getByRole("row", { name: /Hebron Logistics/ }).getByText(c("Grace period", "فترة سماح"), { exact: true })).toHaveCount(0);
    await expect(table.getByRole("row", { name: /Hebron Logistics/ }).getByText(c("Read-only", "للقراءة فقط"), { exact: true })).toHaveCount(0);
    await openDetails(page, locale);
    await expect(page.getByRole("region", { name: c("Company summary", "ملخص الشركة") }).getByText(c("Read-only", "للقراءة فقط"), { exact: true })).toBeVisible();
  });

test("OD-99 Subscription tab chip: Grace with days left, Grace ends today, Read-only; never Ended", async ({ page }) => {
  current = { endsOn: "2026-11-30", ended: true, phase: "GRACE", graceEndsOn: "2026-12-07", readOnlySince: "2026-12-08" };
  await openDetails(page, "en", "subscription");
  const card = page.getByRole("region", { name: "Current plan" });
  await expect(card.getByText("Grace, 5 days left", { exact: true })).toBeVisible();
  current = { ...current, graceEndsOn: "2026-12-02", readOnlySince: "2026-12-03" };
  await page.reload();
  await expect(card.getByText("Grace ends today", { exact: true })).toBeVisible();
  current = { endsOn: "2026-11-01", ended: true, phase: "READ_ONLY", graceEndsOn: "2026-11-08", readOnlySince: "2026-11-09" };
  await page.reload();
  await expect(card.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(card.getByText("Ended", { exact: true })).toHaveCount(0);
  await openDetails(page, "ar", "subscription");
  await expect(page.getByRole("region", { name: "الباقة الحالية" }).getByText("للقراءة فقط", { exact: true })).toBeVisible();
});
