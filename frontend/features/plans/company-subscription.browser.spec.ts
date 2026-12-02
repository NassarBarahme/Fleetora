import { d2Screenshot } from "@/tests/d2-screenshots";
import { chooseSelect } from "@/tests/select-option";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";

// OD-62..OD-68: the Subscription section of the platform company details page.
const userId = "10000000-0000-4000-8000-000000000001";
const companyId = "30000000-0000-4000-8000-000000000001";
const basicId = "20000000-0000-4000-8000-000000000001";
const legacyId = "20000000-0000-4000-8000-000000000002";
const exceptionId = "40000000-0000-4000-8000-000000000001";
const paymentId = "50000000-0000-4000-8000-000000000001";
const today = "2026-12-01";
const plan = (id: string, nameAr: string, nameEn: string, legacy: boolean, limits: Record<string, number | null>) => ({
  id, status: "ACTIVE", legacy, revision: 1, versionId: `${id.slice(0, 35)}9`, version: 1, nameAr, nameEn, descriptionAr: null, descriptionEn: null,
  ...limits, createdAt: "2026-11-20T08:00:00Z", updatedAt: "2026-11-20T08:00:00Z",
});
const basic = plan(basicId, "الأساسية", "Basic", false, { maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 });
const legacy = plan(legacyId, "الباقة القديمة", "Legacy", true, { maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null });
const company = {
  id: companyId, name: "Subscription Company", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, currency: "JOD",
  platformPlan: { nameAr: "الأساسية", nameEn: "Basic", version: 1 }, revision: 2, createdAt: "2026-01-16T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z",
};
function initialSubscription() {
  return {
    companyId, currency: "JOD", today,
    current: { sequence: 2, planId: basicId, versionId: basic.versionId, nameAr: "الأساسية", nameEn: "Basic", version: 1, legacy: false, planStatus: "ACTIVE", startsOn: today, endsOn: "2027-11-30", ended: false },
    limits: { plan: { maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 }, effective: { maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 } },
    assignments: [
      { id: "a2", sequence: 2, from: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, to: { nameAr: "الأساسية", nameEn: "Basic", version: 1 }, startsOn: today, endsOn: "2027-11-30", reason: "Upgrade after pilot", actorName: "Platform Owner", createdAt: "2026-12-01T08:00:00Z" },
      { id: "a1", sequence: 1, from: null, to: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, startsOn: "2026-01-16", endsOn: null, reason: "Initial plan link (OD-57)", actorName: null, createdAt: "2026-01-16T08:00:00Z" },
    ],
    exceptions: [
      { id: exceptionId, limitKey: "maxDrivers", value: 12, reason: "Ramadan peak", endsOn: "2027-03-31", state: "ACTIVE", revision: 1, createdByName: "Platform Owner", createdAt: "2026-12-01T08:00:00Z", removedAt: null as string | null, removedByName: null as string | null },
    ],
    payments: [
      { id: paymentId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "150.250", currency: "JOD", note: "Bank transfer", revision: 1, recordedByName: "Platform Owner", createdAt: "2026-12-01T09:00:00Z", voidedAt: null as string | null, voidedByName: null as string | null, voidReason: null as string | null },
    ],
  };
}
let server: Server, sub: ReturnType<typeof initialSubscription>, writes: { path: string; body: Record<string, unknown> }[], searches: string[], failNext: { status: number; message: string } | null;
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = (data: unknown) => res.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session")
      return send({ id: userId, name: "Platform Owner", email: "owner@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null });
    if (url.pathname === "/platform/me") return send({ userId, name: "Platform Owner", email: "owner@example.invalid" });
    if (url.pathname === "/platform/plans") {
      searches.push(url.searchParams.get("search") ?? "");
      const query = (url.searchParams.get("search") ?? "").toLowerCase();
      return send({ items: [legacy, basic].filter((p) => !query || p.nameEn.toLowerCase().includes(query) || p.nameAr.includes(query)) });
    }
    if (url.pathname === `/platform/companies/${companyId}`)
      return send({ company, primaryAdminId: null, admins: [], events: [] });
    const base = `/platform/companies/${companyId}/subscription`;
    if (url.pathname === base) return send(sub);
    if (req.method === "POST" && url.pathname.startsWith(base)) {
      writes.push({ path: url.pathname.slice(base.length), body });
      if (failNext) {
        const failure = failNext;
        failNext = null;
        return res.writeHead(failure.status).end(JSON.stringify({ success: false, message: failure.message }));
      }
      if (url.pathname.endsWith("/assignments")) {
        const to = body.planId === legacyId ? legacy : basic;
        sub = { ...sub, current: { ...sub.current, sequence: sub.current.sequence + 1, planId: to.id, nameAr: to.nameAr, nameEn: to.nameEn, legacy: to.legacy, endsOn: body.endsOn },
          assignments: [{ ...sub.assignments[0], id: "a3", sequence: sub.current.sequence + 1, reason: body.reason, endsOn: body.endsOn }, ...sub.assignments] };
        return send(sub);
      }
      if (url.pathname.endsWith("/remove")) {
        sub = { ...sub, exceptions: sub.exceptions.map((e) => ({ ...e, state: "REMOVED", revision: 2, removedAt: "2026-12-01T10:00:00Z", removedByName: "Platform Owner" })) };
        return send(sub);
      }
      if (url.pathname.endsWith("/exceptions")) {
        const added = { id: "40000000-0000-4000-8000-000000000002", limitKey: body.limitKey, value: body.value, reason: body.reason, endsOn: body.endsOn, state: "ACTIVE", revision: 1, createdByName: "Platform Owner", createdAt: "2026-12-01T10:00:00Z", removedAt: null as string | null, removedByName: null as string | null };
        sub = { ...sub, exceptions: [added, ...sub.exceptions] };
        return send({ ...sub, exception: added });
      }
      if (url.pathname.endsWith("/void")) {
        sub = { ...sub, payments: sub.payments.map((p) => ({ ...p, revision: 2, voidedAt: "2026-12-01T10:00:00Z", voidedByName: "Platform Owner", voidReason: body.reason })) };
        return send(sub);
      }
      const payment = { id: "50000000-0000-4000-8000-000000000002", periodFrom: body.periodFrom, periodTo: body.periodTo, amount: body.amount, currency: body.currency, note: body.note, revision: 1, recordedByName: "Platform Owner", createdAt: "2026-12-01T10:00:00Z", voidedAt: null as string | null, voidedByName: null as string | null, voidReason: null as string | null };
      sub = { ...sub, payments: [payment, ...sub.payments] };
      return send({ ...sub, payment });
    }
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
test.beforeEach(async ({ context }) => {
  sub = initialSubscription(); writes = []; searches = []; failNext = null;
  await context.addCookies([{ name: "fleetora_access", value: "fixture-access", url: "http://localhost:3100", httpOnly: true }]);
});
async function open(page: Page, locale: "en" | "ar" = "en") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.goto(`/platform/companies/${companyId}`);
  const section = page.getByRole("region", { name: locale === "ar" ? "الاشتراك" : "Subscription" });
  await expect(section).toBeVisible();
  await expect(section.getByText(locale === "ar" ? "الأساسية · الإصدار 1" : "Basic · Version 1", { exact: true })).toBeVisible();
  return section;
}
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
/** Dialog screenshots: the page behind a modal is inert, so d2Screenshot's language check cannot run. */
async function dialogShot(page: Page, name: string) {
  const root = process.env.FLEETORA_D2_SCREENSHOT_ROOT, stage = process.env.FLEETORA_D2_SCREENSHOT_STAGE;
  if (!root || !["before", "after"].includes(stage ?? "")) return;
  await mkdir(path.join(root, stage!), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, stage!, `${name}.png`), animations: "disabled", caret: "initial" });
}

for (const locale of ["en", "ar"] as const)
  test(`OD-62/OD-66 shows the current plan, OD-21 dates, effective limits, exceptions, payments and history (${locale})`, async ({ page }) => {
    const section = await open(page, locale);
    const ar = locale === "ar";
    await expect(section).toContainText("01/12/2026");
    await expect(section).toContainText("30/11/2027");
    const limits = section.getByRole("group", { name: ar ? "الحدود الفعلية" : "Effective limits" });
    await expect(limits).toContainText(ar ? "السائقون" : "Drivers");
    await expect(limits).toContainText("12");
    await expect(limits).toContainText(ar ? "الباقة: 5" : "Plan: 5");
    await expect(limits.getByText(ar ? "بلا حدود" : "Unlimited", { exact: true })).toHaveCount(1);
    await expect(section.getByRole("list", { name: ar ? "استثناءات الحدود" : "Limit exceptions" })).toContainText("Ramadan peak");
    const payments = section.getByRole("list", { name: ar ? "الدفعات" : "Payments" });
    await expect(payments).toContainText("150.250 JOD");
    await expect(payments).toContainText("01/12/2026 – 31/12/2026");
    const history = section.getByRole("list", { name: ar ? "سجل الباقات" : "Plan history" });
    await expect(history.getByRole("listitem")).toHaveCount(2);
    await expect(history).toContainText("Upgrade after pilot");
    await expect(history).toContainText(ar ? "الباقة القديمة ← الأساسية" : "Legacy → Basic");
    await expect(page.locator("main .bg-action-background:visible")).toHaveCount(1);
    if (ar) await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await d2Screenshot(page, `subscription-${locale}-1440`);
  });

test("OD-62/OD-65 changes the plan through the server-searched plan picker, starting today", async ({ page }) => {
  const section = await open(page);
  await section.getByRole("button", { name: "Change plan" }).click();
  const form = dialog(page, "Change plan");
  await expect(form).toContainText("Starts today: 01/12/2026");
  await form.getByRole("button", { name: "Save plan change" }).click();
  await expect(form.getByText("Choose a plan.")).toBeVisible();
  expect(writes).toEqual([]);
  const picker = form.getByRole("combobox", { name: "Plan" });
  await picker.fill("bas");
  await expect.poll(() => searches).toContain("bas");
  await page.getByRole("option", { name: /Basic/ }).click();
  await form.getByRole("textbox", { name: "End date (optional)" }).fill("31/12/2027");
  await form.getByLabel("Reason").fill("Annual renewal");
  await form.getByRole("button", { name: "Save plan change" }).click();
  await expect(form).toBeHidden();
  expect(writes).toEqual([{ path: "/assignments", body: { planId: basicId, endsOn: "2027-12-31", reason: "Annual renewal", expectedSequence: 2 } }]);
  await expect(section.getByRole("status")).toContainText("Plan changed.");
  await expect(section.getByRole("list", { name: "Plan history" }).getByRole("listitem")).toHaveCount(3);
});

test("OD-64 Legacy has no end date; OD-60/stale rejections show their own messages and reload", async ({ page }) => {
  const section = await open(page);
  await section.getByRole("button", { name: "Change plan" }).click();
  const form = dialog(page, "Change plan");
  await form.getByRole("combobox", { name: "Plan" }).fill("leg");
  await page.getByRole("option", { name: /Legacy/ }).click();
  await expect(form.getByRole("textbox", { name: "End date (optional)" })).toHaveCount(0);
  await expect(form).toContainText("Legacy has no end date.");
  await form.getByLabel("Reason").fill("Back to Legacy");
  failNext = { status: 409, message: "Archived plans cannot be assigned" };
  await form.getByRole("button", { name: "Save plan change" }).click();
  await expect(form.getByRole("alert")).toHaveText("Archived plans cannot be assigned. Choose an active plan.");
  failNext = { status: 409, message: "Subscription changed; reload and try again" };
  await form.getByRole("button", { name: "Save plan change" }).click();
  await expect(form.getByRole("alert")).toHaveText("This subscription changed. It has been reloaded; review and try again.");
  expect(writes.map((w) => w.body.endsOn)).toEqual([null, null]);
});

test("OD-66 adds a raise-only exception with our own validation messages, and removes one with confirmation", async ({ page }) => {
  const section = await open(page);
  await section.getByRole("button", { name: "Add exception" }).click();
  const form = dialog(page, "Add limit exception");
  await chooseSelect(form.getByRole("combobox", { name: "Limit" }), "maxStaffUsers");
  await expect(form).toContainText("Plan value: 3. The new limit must be higher.");
  await form.getByLabel("New limit").fill("3");
  await form.getByLabel("Reason").fill("Seasonal staff");
  await form.getByRole("button", { name: "Add the exception" }).click();
  await expect(form.getByText("Enter 4 or more.")).toBeVisible();
  expect(writes).toEqual([]);
  await form.getByLabel("New limit").fill("6");
  await form.getByRole("button", { name: "Add the exception" }).click();
  await expect(form).toBeHidden();
  expect(writes).toEqual([{ path: "/exceptions", body: { limitKey: "maxStaffUsers", value: 6, reason: "Seasonal staff", endsOn: null } }]);
  await section.getByRole("button", { name: "Add exception" }).click();
  await chooseSelect(form.getByRole("combobox", { name: "Limit" }), "maxParcelsPerMonth");
  await form.getByLabel("Unlimited").check();
  await expect(form.getByLabel("New limit")).toHaveCount(0);
  await form.getByLabel("Reason").fill("Pilot");
  await form.getByRole("button", { name: "Add the exception" }).click();
  await expect(form).toBeHidden();
  expect(writes[1].body).toMatchObject({ limitKey: "maxParcelsPerMonth", value: null });
  await section.getByRole("button", { name: "Remove exception for Drivers" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove exception?" });
  await expect(confirm).toContainText("Drivers returns to the plan value");
  await confirm.getByRole("button", { name: "Remove exception" }).click();
  await expect(confirm).toBeHidden();
  expect(writes[2]).toEqual({ path: `/exceptions/${exceptionId}/remove`, body: { revision: 1 } });
  await expect(section.getByRole("list", { name: "Limit exceptions" })).toContainText("Removed");
});

test("OD-18/OD-63/OD-67 records a payment in the company currency by default and voids one with a reason", async ({ page }) => {
  const section = await open(page);
  await section.getByRole("button", { name: "Record payment" }).click();
  const form = dialog(page, "Record payment");
  await expect(form.getByRole("combobox", { name: "Currency" })).toContainText("JOD");
  await form.getByRole("textbox", { name: "Period" }).fill("01/01/2027 - 31/01/2027");
  await form.getByLabel("Amount").fill("12.5555");
  await form.getByRole("button", { name: "Record the payment" }).click();
  await expect(form.getByText("Enter an amount greater than 0 with up to 3 decimals.")).toBeVisible();
  expect(writes).toEqual([]);
  await form.getByLabel("Amount").fill("75.500");
  await form.getByLabel("Note (optional)").fill("Cash at office");
  await form.getByRole("button", { name: "Record the payment" }).click();
  await expect(form).toBeHidden();
  expect(writes).toEqual([{ path: "/payments", body: { periodFrom: "2027-01-01", periodTo: "2027-01-31", amount: "75.500", currency: "JOD", note: "Cash at office" } }]);
  await section.getByRole("button", { name: "Void payment for 01/12/2026 – 31/12/2026" }).click();
  const voiding = dialog(page, "Void payment");
  await voiding.getByLabel("Reason").fill("Duplicate entry");
  await voiding.getByRole("button", { name: "Void the payment" }).click();
  await expect(voiding).toBeHidden();
  expect(writes[1]).toEqual({ path: `/payments/${paymentId}/void`, body: { revision: 1, reason: "Duplicate entry" } });
  const voided = section.getByRole("list", { name: "Payments" }).getByRole("listitem").filter({ hasText: "150.250 JOD" });
  await expect(voided).toContainText("Voided");
  await expect(voided).toContainText("Duplicate entry");
  await expect(voided.getByRole("button")).toHaveCount(0);
});

test("UI-00 the period calendar opens fully inside the payment dialog without scrolling or clipping it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const section = await open(page);
  await section.getByRole("button", { name: "Record payment" }).click();
  const form = dialog(page, "Record payment");
  await form.getByRole("button", { name: "Open calendar for Period" }).click();
  const calendar = page.getByRole("dialog", { name: /Calendar for Period/ });
  await expect(calendar.getByRole("button", { name: /31/ }).first()).toBeInViewport({ ratio: 1 });
  await expect(form.getByRole("textbox", { name: "Period" })).toBeInViewport({ ratio: 1 });
  expect(await form.evaluate((element) => element.scrollTop)).toBe(0);
});

for (const locale of ["en", "ar"] as const)
  for (const width of [1440, 390])
    test(`UI-00 section and every dialog fit ${width}px in ${locale}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const section = await open(page, locale);
      const ar = locale === "ar";
      expect(await noHorizontalScroll(page)).toBe(true);
      await d2Screenshot(page, `subscription-section-${locale}-${width}`);
      const dialogs: [string, string, string][] = [
        [ar ? "تغيير الباقة" : "Change plan", ar ? "تغيير الباقة" : "Change plan", "change-plan"],
        [ar ? "إضافة استثناء" : "Add exception", ar ? "إضافة استثناء للحد" : "Add limit exception", "add-exception"],
        [ar ? "تسجيل دفعة" : "Record payment", ar ? "تسجيل دفعة" : "Record payment", "record-payment"],
        [ar ? "إلغاء الدفعة 01/12/2026 – 31/12/2026" : "Void payment for 01/12/2026 – 31/12/2026", ar ? "إلغاء الدفعة" : "Void payment", "void-payment"],
        [ar ? "إزالة استثناء السائقون" : "Remove exception for Drivers", ar ? "إزالة الاستثناء؟" : "Remove exception?", "remove-exception"],
      ];
      for (const [button, title, name] of dialogs) {
        await section.getByRole("button", { name: button, exact: true }).click();
        const open = page.getByRole("dialog", { name: title });
        await expect(open).toBeVisible();
        expect(await noHorizontalScroll(page)).toBe(true);
        await dialogShot(page, `subscription-${name}-${locale}-${width}`);
        await page.keyboard.press("Escape");
        await expect(open).toBeHidden();
      }
      expect(writes).toEqual([]);
    });
