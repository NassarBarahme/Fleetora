import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";

const companyId = "50000000-0000-4000-8000-000000000001";
type Subscription = { phase: string; endsOn?: string | null; graceEndsOn?: string | null; readOnlySince?: string | null };
const grace: Subscription = { phase: "GRACE", endsOn: "2026-12-01", graceEndsOn: "2026-12-08", readOnlySince: "2026-12-09" };
const readOnly: Subscription = { phase: "READ_ONLY", endsOn: "2026-11-01", graceEndsOn: "2026-11-08", readOnlySince: "2026-11-09" };
const active: Subscription = { phase: "ACTIVE", endsOn: null, graceEndsOn: null, readOnlySince: null };
let server: Server, role: string, subscription: Subscription, writes: string[];

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    const send = (data: unknown) => res.end(JSON.stringify({ success: true, data }));
    // OD-98: the one backend refusal for company users, on every write form.
    const refuse = () => res.writeHead(409).end(JSON.stringify({
      success: false, data: null, code: "SUBSCRIPTION_READ_ONLY",
      message: "Your company's subscription ended on 2026-11-01 and is read-only since 2026-11-09.",
      details: { endedOn: "2026-11-01", readOnlySince: "2026-11-09" }, timestamp: "2026-12-03T00:00:00Z",
    }));
    if (url.pathname === "/auth/session")
      return send({
        id: "50000000-0000-4000-8000-000000000002", name: "Read-only Admin", email: null, role, orgId: companyId,
        company: { id: companyId, name: "Read-only Logistics", currency: "ILS", approvalStatus: "ACTIVE", subscription },
      });
    if (url.pathname === "/drivers" && req.method === "POST") {
      writes.push(url.pathname);
      return refuse();
    }
    if (url.pathname === "/drivers/phone-check") return send({ companyId, duplicate: false });
    if (url.pathname === "/drivers/counts") return send({ companyId, total: 0, counts: { ACTIVE: 0, SUSPENDED: 0, NO_VEHICLE: 0, APP_NOT_ACTIVATED: 0 } });
    if (url.pathname === "/drivers") return send({ companyId, items: [], page: 1, pageSize: 20, hasNext: false });
    if (url.pathname === "/vehicles" && req.method === "POST") {
      writes.push(url.pathname);
      return refuse();
    }
    if (url.pathname === "/vehicles")
      return send({
        companyId, catalog: [], items: [],
        page: Number(url.searchParams.get("page") ?? 1),
        pageSize: Number(url.searchParams.get("pageSize") ?? 20),
        hasNext: false,
      });
    if (url.pathname === "/warehouses" && req.method === "POST") {
      writes.push(url.pathname);
      return refuse();
    }
    if (url.pathname === "/warehouses")
      return send({
        companyId, items: [],
        page: Number(url.searchParams.get("page") ?? 1),
        pageSize: Number(url.searchParams.get("pageSize") ?? 20),
        hasNext: false,
      });
    res.writeHead(503).end(JSON.stringify({ success: false }));
  });
  await new Promise<void>((resolve) => server.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  role = "COMPANY_ADMIN";
  subscription = grace;
  writes = [];
  await context.addCookies([{ name: "fleetora_access", value: "read-only-fixture", url: "http://localhost:3100", httpOnly: true }]);
});
const banner = (page: Page) => page.getByRole("status").filter({ hasText: /subscription|read-only|اشتراك|للقراءة فقط|company cannot|الشركة/ });
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function open(page: Page, locale: "en" | "ar", width = 1440, path = "/app/drivers") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
}

const copy = {
  en: {
    grace: "Your subscription ended on 01/12/2026. Everything still works until 08/12/2026; the company becomes read-only on 09/12/2026. Contact the Fleetora platform team to renew the plan.",
    readOnly: "Your company is read-only since 09/11/2026. Existing parcels, collections and settlements continue; new parcels, merchants, drivers and team members cannot be added. Contact the Fleetora platform team to renew the plan.",
  },
  ar: {
    grace: "انتهى اشتراك شركتك في 01/12/2026. يستمر كل شيء بالعمل حتى 08/12/2026، وتصبح الشركة للقراءة فقط في 09/12/2026. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
    readOnly: "شركتك للقراءة فقط منذ 09/11/2026. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة طرود أو تجار أو سائقين أو أعضاء فريق جدد. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  },
} as const;

for (const locale of ["en", "ar"] as const)
  for (const width of [1440, 390])
    test(`OD-98 banner under the header: GRACE warning, READ_ONLY danger, never while ACTIVE (${locale}, ${width}px)`, async ({ page }) => {
      await open(page, locale, width);
      const strip = banner(page);
      await expect(strip).toHaveText(copy[locale].grace);
      await expect(strip).toHaveClass(/bg-warning-background/);
      await expect(strip.locator("svg[aria-hidden='true']")).toHaveCount(1);
      await expect(strip.getByRole("button")).toHaveCount(0);
      expect(await noHorizontalScroll(page)).toBe(true);
      subscription = readOnly;
      await page.reload();
      await expect(banner(page)).toHaveText(copy[locale].readOnly);
      await expect(banner(page)).toHaveClass(/bg-danger-background/);
      expect(await noHorizontalScroll(page)).toBe(true);
      subscription = active;
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(banner(page)).toHaveCount(0);
    });

test("OD-98/OD-91 merchant users see no plan details: nothing in GRACE, contact the company in READ_ONLY", async ({ page }) => {
  role = "MERCHANT";
  await page.context().addCookies([{ name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  subscription = { phase: "GRACE" };
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  subscription = { phase: "READ_ONLY" };
  await page.reload();
  await expect(banner(page)).toHaveText("The company cannot accept new requests right now. Existing parcels continue — please contact the company.");
  await expect(page.getByText(/2026/)).toHaveCount(0);
});

/** OD-98: the exact refusal every company-app write must show, in both locales. */
const refusal = {
  en: "Your company's subscription ended on 01/11/2026 and is read-only since 09/11/2026. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.",
  ar: "انتهى اشتراك شركتك في 01/11/2026 وأصبحت للقراءة فقط منذ 09/11/2026. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة سجلات جديدة. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
} as const;

for (const locale of ["en", "ar"] as const)
  test(`OD-98 a refused driver add explains read-only with dates and keeps the user signed in (${locale})`, async ({ page }) => {
    subscription = readOnly;
    await open(page, locale);
    const add = locale === "ar" ? "إضافة سائق" : "Add driver";
    await page.getByRole("button", { name: add, exact: true }).first().click();
    const editor = page.getByRole("dialog", { name: add });
    await editor.getByLabel(locale === "ar" ? "الاسم الكامل" : "Full name").fill("Lina Haddad");
    await editor.getByLabel(locale === "ar" ? "رقم الهاتف" : "Phone number").fill("+970591112222");
    await editor.getByRole("button", { name: add, exact: true }).click();
    await expect(editor.getByRole("alert")).toHaveText(refusal[locale]);
    expect(writes).toEqual(["/drivers"]);
    await expect(page).toHaveURL(/\/app\/drivers/);
  });

for (const locale of ["en", "ar"] as const)
  test(`OD-98 a refused vehicle register explains read-only, never the plate conflict (${locale})`, async ({ page }) => {
    subscription = readOnly;
    await open(page, locale, 1440, "/app/vehicles");
    const register = locale === "ar" ? "تسجيل مركبة" : "Register vehicle";
    await expect(page.getByRole("main").getByRole("heading", { name: locale === "ar" ? "المركبات" : "Vehicles", exact: true })).toBeVisible();
    await page.getByRole("button", { name: register, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: register });
    await dialog.getByLabel(locale === "ar" ? "لوحة المركبة" : "License plate").fill("RO-1");
    await dialog.getByRole("button", { name: register, exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText(refusal[locale]);
    await expect(page.getByText(locale === "ar"
      ? "رقم اللوحة أو المركبة مستخدم بالفعل، أو تغير التعيين. حدّث البيانات قبل إعادة المحاولة."
      : "This plate or vehicle is already in use, or the assignment changed. Refresh before trying again.")).toHaveCount(0);
    expect(writes).toEqual(["/vehicles"]);
    await expect(page).toHaveURL(/\/app\/vehicles/);
  });

for (const locale of ["en", "ar"] as const)
  test(`OD-98 a refused warehouse add explains read-only, never the archive conflict (${locale})`, async ({ page }) => {
    subscription = readOnly;
    await open(page, locale, 1440, "/app/warehouses");
    const add = locale === "ar" ? "إضافة مستودع" : "Add warehouse";
    await expect(page.getByRole("main").getByRole("heading", { name: locale === "ar" ? "المستودعات" : "Warehouses", exact: true })).toBeVisible();
    await page.getByRole("button", { name: add, exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: add });
    await dialog.getByLabel(locale === "ar" ? "اسم المستودع" : "Warehouse name").fill("Central Depot");
    await dialog.getByLabel(locale === "ar" ? "العنوان" : "Address").fill("12 Market Street");
    await dialog.getByRole("button", { name: add, exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText(refusal[locale]);
    await expect(page.getByText(locale === "ar"
      ? "تمت أرشفة هذا المستودع. استعده قبل التعديل."
      : "This warehouse was archived. Restore it before editing.")).toHaveCount(0);
    expect(writes).toEqual(["/warehouses"]);
    await expect(page).toHaveURL(/\/app\/warehouses/);
  });
