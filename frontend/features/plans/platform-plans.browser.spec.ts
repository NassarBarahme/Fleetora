import { d2Screenshot } from "@/tests/d2-screenshots";
import { chooseSelect } from "@/tests/select-option";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
const id = "10000000-0000-4000-8000-000000000001";
const basicId = "20000000-0000-4000-8000-000000000001";
const legacyId = "20000000-0000-4000-8000-000000000002";
const archivedId = "20000000-0000-4000-8000-000000000003";
const plan = (overrides: Record<string, unknown>) => ({
  id: basicId, status: "ACTIVE", legacy: false, revision: 1, versionId: "30000000-0000-4000-8000-000000000001", version: 1,
  nameAr: "الباقة الأساسية", nameEn: "Basic", descriptionAr: "للشركات الصغيرة", descriptionEn: "For small companies",
  maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000,
  createdAt: "2026-11-20T08:00:00Z", updatedAt: "2026-11-29T08:00:00Z", ...overrides,
});
const legacy = plan({ id: legacyId, legacy: true, nameAr: "الباقة القديمة", nameEn: "Legacy", descriptionAr: null, descriptionEn: null, maxDrivers: null, maxStaffUsers: null, maxParcelsPerMonth: null });
const archived = plan({ id: archivedId, status: "ARCHIVED", revision: 2, nameAr: "باقة قديمة مؤرشفة", nameEn: "Retired", maxDrivers: 1 });
let server: Server, reads: string[], writes: { path: string; body: unknown }[], conflict: string | null, archivedItems: unknown[];
// OD-96: the platform grace setting.
let setting: { graceDays: number; revision: number }, settingConflict: boolean, settingWrites: unknown[];
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const input = raw ? JSON.parse(raw) : {};
    if (url.pathname === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id, name: "Platform fixture", email: "platform@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null } }));
    if (url.pathname === "/platform/me")
      return res.end(JSON.stringify({ success: true, data: { userId: id, name: "Platform fixture", email: "platform@example.invalid" } }));
    if (url.pathname === "/platform/settings" && req.method === "GET") return res.end(JSON.stringify({ success: true, data: setting }));
    if (url.pathname === "/platform/settings" && req.method === "PATCH") {
      settingWrites.push(input);
      if (settingConflict) return res.writeHead(409).end(JSON.stringify({ message: "Settings changed. Refresh before trying again" }));
      setting = { graceDays: input.graceDays, revision: setting.revision + 1 };
      return res.end(JSON.stringify({ success: true, data: setting }));
    }
    if (url.pathname === "/platform/plans" && req.method === "GET") {
      const status = url.searchParams.get("status") ?? "";
      reads.push(status);
      const items = status === "ARCHIVED" ? archivedItems : status === "ALL" ? [legacy, plan({}), ...archivedItems] : [legacy, plan({})];
      return res.end(JSON.stringify({ success: true, data: { items } }));
    }
    if (req.method === "POST" && url.pathname.startsWith("/platform/plans")) {
      writes.push({ path: url.pathname, body: input });
      if (conflict) return res.writeHead(409).end(JSON.stringify({ message: conflict }));
      const result = url.pathname.endsWith("/archive")
        ? plan({ status: "ARCHIVED", revision: 2 })
        : url.pathname.endsWith("/versions")
          ? plan({ ...input, revision: 2, version: 2, versionId: "30000000-0000-4000-8000-000000000002" })
          : plan({ ...input, id: "20000000-0000-4000-8000-000000000004" });
      return res.end(JSON.stringify({ success: true, data: { plan: result } }));
    }
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
test.beforeEach(async ({ context }) => {
  reads = []; writes = []; conflict = null; archivedItems = [archived];
  setting = { graceDays: 7, revision: 0 }; settingConflict = false; settingWrites = [];
  await context.addCookies([
    { name: "fleetora_access", value: "fixture-access", url: "http://localhost:3100", httpOnly: true },
    { name: "fleetora_locale", value: "en", url: "http://localhost:3100" },
  ]);
});
async function open(page: Page, locale: "en" | "ar") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.goto("/platform/plans");
  await expect(page.getByRole("heading", { name: locale === "ar" ? "الباقات" : "Plans", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: locale === "ar" ? "الباقة الأساسية" : "Basic" })).toBeVisible();
}
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const locale of ["en", "ar"] as const)
  test(`OD-59/OD-79 platform navigation is Overview, Companies, Plans, Team, Audit log with Plans current in ${locale}`, async ({ page }) => {
    await open(page, locale);
    const nav = page.getByRole("navigation", { name: locale === "ar" ? "تنقل المنصة" : "Platform navigation" });
    await expect(nav.getByRole("link")).toHaveText(locale === "ar" ? ["نظرة عامة", "الشركات", "الباقات", "الفريق", "سجل التدقيق"] : ["Overview", "Companies", "Plans", "Team", "Audit log"]);
    await expect(nav.getByRole("link", { name: locale === "ar" ? "الباقات" : "Plans" })).toHaveAttribute("aria-current", "page");
    if (locale === "ar") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

for (const locale of ["en", "ar"] as const)
  test(`OD-60 lists plans with status, limits, unlimited and OD-21 dates; Legacy is locked (${locale})`, async ({ page }) => {
    await open(page, locale);
    expect(reads).toEqual(["ACTIVE"]);
    const basic = page.getByRole("article", { name: locale === "ar" ? "الباقة الأساسية" : "Basic" });
    await expect(basic).toContainText(locale === "ar" ? "نشطة" : "Active");
    await expect(basic).toContainText(locale === "ar" ? "للشركات الصغيرة" : "For small companies");
    await expect(basic).toContainText("29/11/2026");
    await expect(basic).toContainText("1000");
    await expect(basic.getByRole("button", { name: locale === "ar" ? "تعديل الباقة" : "Edit plan" })).toBeVisible();
    await expect(basic.getByRole("button", { name: locale === "ar" ? "أرشفة الباقة" : "Archive plan" })).toBeVisible();
    const legacyCard = page.getByRole("article", { name: locale === "ar" ? "الباقة القديمة" : "Legacy" });
    await expect(legacyCard.getByText(locale === "ar" ? "بلا حدود" : "Unlimited", { exact: true })).toHaveCount(4);
    await expect(legacyCard.getByRole("button")).toHaveCount(0);
    await expect(legacyCard).toContainText(locale === "ar" ? "الباقة القديمة مقفلة ولا يمكن تعديلها أو أرشفتها." : "The Legacy plan is locked and cannot be edited or archived.");
    await expect(page.locator("main .bg-action-background:visible")).toHaveCount(1);
    await d2Screenshot(page, `plans-${locale}-1440`);
  });

test("OD-60 archived plans are behind the status filter and read-only; empty filter shows an empty state", async ({ page }) => {
  await open(page, "en");
  await chooseSelect(page.getByLabel("Status", { exact: true }), "ARCHIVED");
  const retired = page.getByRole("article", { name: "Retired" });
  await expect(retired).toContainText("Archived");
  await expect(retired.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Basic" })).toHaveCount(0);
  archivedItems = [];
  await chooseSelect(page.getByLabel("Status", { exact: true }), "ALL");
  await chooseSelect(page.getByLabel("Status", { exact: true }), "ARCHIVED");
  await expect(page.getByText("No archived plans.", { exact: true })).toBeVisible();
  expect(reads).toEqual(["ACTIVE", "ARCHIVED", "ALL", "ARCHIVED"]);
  expect(writes).toEqual([]);
});

for (const locale of ["en", "ar"] as const)
  test(`OD-60 create form uses its own messages, then sends empty limits as unlimited (${locale})`, async ({ page }) => {
    await open(page, locale);
    const ar = locale === "ar";
    await page.getByRole("button", { name: ar ? "إنشاء باقة" : "Create plan", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: ar ? "إنشاء باقة" : "Create plan" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: ar ? "إنشاء الباقة" : "Create the plan", exact: true }).click();
    const nameAr = dialog.getByLabel(ar ? "الاسم بالعربية" : "Name in Arabic", { exact: true });
    await expect(nameAr).toBeFocused();
    await expect(nameAr).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByText(ar ? "هذا الحقل مطلوب." : "This field is required.").first()).toBeVisible();
    await nameAr.fill("باقة النمو");
    await dialog.getByLabel(ar ? "الاسم بالإنجليزية" : "Name in English", { exact: true }).fill("Growth");
    const drivers = dialog.getByLabel(ar ? "حد السائقين" : "Drivers limit", { exact: true });
    await drivers.fill("-1");
    await dialog.getByRole("button", { name: ar ? "إنشاء الباقة" : "Create the plan", exact: true }).click();
    await expect(dialog.getByText(ar ? "أدخل 0 أو أكثر." : "Enter 0 or more.")).toBeVisible();
    expect(writes).toEqual([]);
    await drivers.fill("12");
    await dialog.getByRole("button", { name: ar ? "إنشاء الباقة" : "Create the plan", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: ar ? "أُنشئت الباقة." : "Plan created." })).toBeVisible();
    expect(writes).toEqual([{ path: "/platform/plans", body: { nameAr: "باقة النمو", nameEn: "Growth", descriptionAr: null, descriptionEn: null, maxDrivers: 12, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null } }]);
  });

test("OD-60 editing saves a new version with the expected revision; a stale edit explains the conflict", async ({ page }) => {
  await open(page, "en");
  await page.getByRole("article", { name: "Basic" }).getByRole("button", { name: "Edit plan" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit plan" });
  await expect(dialog).toContainText("Saving creates version 2. Companies on earlier versions keep them.");
  await expect(dialog.getByLabel("Name in English", { exact: true })).toHaveValue("Basic");
  await expect(dialog.getByLabel("Merchants limit", { exact: true })).toHaveValue("");
  await dialog.getByLabel("Name in English", { exact: true }).fill("Basic plus");
  conflict = "Plan changed; reload and try again";
  await dialog.getByRole("button", { name: "Save as new version", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("This plan changed. Refresh and try again.");
  await expect(dialog.getByLabel("Name in English", { exact: true })).toHaveValue("Basic plus");
  conflict = null;
  await dialog.getByRole("button", { name: "Save as new version", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved as version 2." })).toBeVisible();
  expect(writes.map((write) => write.path)).toEqual([`/platform/plans/${basicId}/versions`, `/platform/plans/${basicId}/versions`]);
  expect(writes[1].body).toEqual({ revision: 1, nameAr: "الباقة الأساسية", nameEn: "Basic plus", descriptionAr: "للشركات الصغيرة", descriptionEn: "For small companies", maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 });
});

for (const locale of ["en", "ar"] as const)
  test(`OD-60 archive asks for confirmation and sends the expected revision (${locale})`, async ({ page }) => {
    await open(page, locale);
    const ar = locale === "ar";
    const archive = page.getByRole("article", { name: ar ? "الباقة الأساسية" : "Basic" }).getByRole("button", { name: ar ? "أرشفة الباقة" : "Archive plan" });
    await archive.click();
    const confirm = page.getByRole("dialog", { name: ar ? "أرشفة الباقة؟" : "Archive plan?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(archive).toBeFocused();
    expect(writes).toEqual([]);
    await archive.click();
    await confirm.getByRole("button", { name: ar ? "أرشفة الباقة" : "Archive plan", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: ar ? "أُرشفت الباقة." : "Plan archived." })).toBeVisible();
    expect(writes).toEqual([{ path: `/platform/plans/${basicId}/archive`, body: { revision: 1 } }]);
  });

for (const locale of ["en", "ar"] as const)
  test(`OD-60 plans page and form fit 390px without horizontal scrolling (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, locale);
    expect(await noHorizontalScroll(page)).toBe(true);
    await d2Screenshot(page, `plans-${locale}-390`);
    await page.getByRole("button", { name: locale === "ar" ? "إنشاء باقة" : "Create plan", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

for (const locale of ["en", "ar"] as const)
  test(`OD-96 Subscription settings card saves the grace length with its revision (${locale})`, async ({ page }) => {
    const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
    await open(page, locale);
    const card = page.getByRole("region", { name: c("Subscription settings", "إعدادات الاشتراك") });
    const field = card.getByLabel(c("Grace period (days)", "فترة السماح (بالأيام)"));
    await expect(field).toHaveValue("7");
    await expect(card).toContainText(c(
      "After a plan's end date, the company keeps working for this many days, then becomes read-only. Whole days from 0 to 90; applies to every company immediately.",
      "بعد تاريخ انتهاء الباقة تستمر الشركة بالعمل هذا العدد من الأيام ثم تصبح للقراءة فقط. أيام كاملة من 0 إلى 90، وتُطبَّق على جميع الشركات فورًا.",
    ));
    const save = card.getByRole("button", { name: c("Save grace period", "حفظ فترة السماح") });
    await field.fill("91");
    await save.click();
    await expect(card.getByRole("alert")).toHaveText(c("Enter whole days from 0 to 90.", "أدخل أيامًا كاملة من 0 إلى 90."));
    await expect(field).toHaveAttribute("aria-invalid", "true");
    expect(settingWrites).toEqual([]);
    await field.fill("14");
    await save.click();
    await expect(card.getByRole("status")).toHaveText(c("Grace period saved.", "تم حفظ فترة السماح."));
    expect(settingWrites).toEqual([{ graceDays: 14, revision: 0 }]);
    await field.fill("3");
    settingConflict = true;
    await save.click();
    await expect(card.getByRole("alert")).toHaveText(c("This setting changed. Refresh and try again.", "تغيّر هذا الإعداد. حدّث وحاول مجددًا."));
    expect(settingWrites).toEqual([{ graceDays: 14, revision: 0 }, { graceDays: 3, revision: 1 }]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });
