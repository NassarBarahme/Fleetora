import { expect, test, type Locator, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { translate, type TranslationKey } from "@/lib/i18n";

// OD-220 / UI-00: navy sidebar with the company logo and name; light 64px header with the page
// title, "+ New parcel" (admin and operations only) and the user menu; a banner slot under it.
const companyName = "Amina Logistics";
let sessionUser: Record<string, unknown>;
const user = (role = "COMPANY_ADMIN", company: Record<string, unknown> = {}) => ({
  id: "user-1", name: "Amina Hassan", email: "amina@example.com", role, orgId: "company-1",
  company: { id: "company-1", name: companyName, currency: "ILS", ...company },
});
let backend: Server;

test.beforeAll(async () => {
  backend = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/auth/session") response.end(JSON.stringify({ success: true, data: sessionUser }));
    else response.writeHead(503).end(JSON.stringify({ success: false }));
  });
  await new Promise<void>((resolve, reject) => { backend.once("error", reject); backend.listen(3101, "127.0.0.1", resolve); });
});
test.beforeEach(async ({ context, page }) => {
  sessionUser = user();
  await context.addCookies([{ name: "fleetora_access", value: "company-shell-fixture", url: "http://localhost:3100", httpOnly: true }]);
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});
test.afterAll(async () => { backend.closeAllConnections(); await new Promise<void>(resolve => backend.close(() => resolve())); });

const header = (page: Page) => page.locator("header");
const sidebar = (page: Page) => page.getByRole("complementary");
const rect = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected the element to be laid out");
  return box;
};
const fromStart = (locale: "en" | "ar", box: { x: number; width: number }, viewport: number) => locale === "en" ? box.x : viewport - (box.x + box.width);
const tr = (locale: "en" | "ar", key: TranslationKey) => translate(locale, key);
const accountMenu = (page: Page, locale: "en" | "ar") => header(page).getByRole("button", { name: locale === "ar" ? "قائمة الحساب: Amina Hassan" : "Account menu: Amina Hassan", exact: true });
const newParcel = (page: Page, locale: "en" | "ar") => header(page).getByRole("link", { name: tr(locale, "+ New parcel"), exact: true });

for (const locale of ["en", "ar"] as const) {
  test.describe(`company shell in ${locale}`, () => {
    test.beforeEach(async ({ context }) => { await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]); });

    test("sidebar top shows the contained 48px company logo and the company name; no Fleetora word, account block or sign-out", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app");
      const side = sidebar(page);
      await expect(side.getByText(companyName, { exact: true })).toBeVisible();
      const logo = side.getByTestId("company-logo").first();
      const box = await rect(logo);
      expect(Math.round(box.width)).toBe(48);
      expect(Math.round(box.height)).toBe(48);
      expect((await rect(side)).height).toBeGreaterThan(600);
      await expect(side.getByText("Fleetora", { exact: true })).toHaveCount(0);
      await expect(side.getByRole("button", { name: tr(locale, "Log out"), exact: true })).toHaveCount(0);
      await expect(side.getByRole("link", { name: tr(locale, "Account & security"), exact: true })).toHaveCount(0);
      await expect(side.getByRole("button", { name: tr(locale, "Language"), exact: true })).toHaveCount(0);
    });

    test("sidebar bottom says Powered by Fleetora with the Fleetora mark", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app");
      const powered = sidebar(page).getByText(tr(locale, "Powered by Fleetora"), { exact: true });
      await expect(powered).toBeVisible();
      const [poweredBox, sideBox, navBox] = await Promise.all([rect(powered), rect(sidebar(page)), rect(sidebar(page).getByRole("navigation"))]);
      expect(poweredBox.y + poweredBox.height).toBeGreaterThan(sideBox.y + sideBox.height - 48);
      expect(poweredBox.y).toBeGreaterThanOrEqual(navBox.y + navBox.height - 1);
    });

    for (const width of [1440, 1024]) {
      test(`header is a light 64px bar: title, then + New parcel, then the user menu at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/app/parcels");
        const bar = header(page);
        await expect(bar).toHaveCSS("height", "64px");
        await expect(bar).toHaveCSS("background-color", "rgb(255, 255, 255)");
        await expect(bar).toHaveCSS("border-bottom-width", "1px");
        await expect(bar.getByTestId("company-chip")).toHaveCount(0);
        const title = bar.getByRole("heading", { level: 1 });
        const create = newParcel(page, locale);
        const menu = accountMenu(page, locale);
        await expect(title).toBeVisible();
        await expect(create).toBeVisible();
        await expect(menu).toBeVisible();
        const [t, c, m] = (await Promise.all([rect(title), rect(create), rect(menu)])).map(box => fromStart(locale, box, width));
        expect(t).toBeLessThan(c);
        expect(c).toBeLessThan(m);
        await expect(create).toHaveCSS("background-color", "rgb(11, 31, 51)");
        await expect(create).toHaveCSS("color", "rgb(255, 255, 255)");
        await expect(bar.getByRole("button", { name: tr(locale, "Open navigation"), exact: true })).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });
    }

    for (const role of ["COMPANY_ADMIN", "OPERATIONS", "WAREHOUSE", "ACCOUNTANT"]) {
      test(`+ New parcel is ${role === "COMPANY_ADMIN" || role === "OPERATIONS" ? "shown" : "not shown"} to ${role}`, async ({ page }) => {
        sessionUser = user(role);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto("/app/operations");
        await expect(header(page).getByRole("heading", { level: 1 })).toBeVisible();
        await expect(newParcel(page, locale)).toHaveCount(role === "COMPANY_ADMIN" || role === "OPERATIONS" ? 1 : 0);
      });
    }

    test("user menu: name, role, account, language and sign-out; company items for administrators only", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app");
      await accountMenu(page, locale).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByText("Amina Hassan", { exact: true })).toBeVisible();
      await expect(menu.getByText(tr(locale, "Company administrator"), { exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: tr(locale, "Account & security"), exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: locale === "ar" ? "إعدادات الشركة" : "Company settings", exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: locale === "ar" ? "المقر" : "Headquarters", exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitemradio", { name: tr(locale, "Switch language to English") })).toBeVisible();
      await expect(menu.getByRole("menuitemradio", { name: tr(locale, "Switch language to Arabic") })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: tr(locale, "Log out"), exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(accountMenu(page, locale)).toBeFocused();
    });

    test("user menu offers no company settings or headquarters to an operations user", async ({ page }) => {
      sessionUser = user("OPERATIONS");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app/operations");
      await accountMenu(page, locale).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem", { name: tr(locale, "Account & security"), exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: locale === "ar" ? "إعدادات الشركة" : "Company settings", exact: true })).toHaveCount(0);
      await expect(menu.getByRole("menuitem", { name: locale === "ar" ? "المقر" : "Headquarters", exact: true })).toHaveCount(0);
    });

    test("choosing the other language in the user menu switches the page language", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app");
      const other = locale === "en" ? "ar" : "en";
      await accountMenu(page, locale).click();
      await page.getByRole("menuitemradio", { name: tr(locale, other === "ar" ? "Switch language to Arabic" : "Switch language to English") }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", other);
    });

    test("at 390px the header is the menu button, the title and a + New parcel icon; the account block is in the navigation", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/app/parcels");
      const bar = header(page);
      const nav = bar.getByRole("button", { name: tr(locale, "Open navigation"), exact: true });
      const title = bar.getByRole("heading", { level: 1 });
      const create = newParcel(page, locale);
      await expect(create).toBeVisible();
      await expect(accountMenu(page, locale)).toBeHidden();
      const order = (await Promise.all([rect(nav), rect(title), rect(create)])).map(box => fromStart(locale, box, 390));
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(Math.min((await rect(nav)).width, (await rect(create)).width, (await rect(create)).height)).toBeGreaterThanOrEqual(40);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await nav.click();
      const drawer = page.getByRole("dialog");
      await expect(drawer.getByText(companyName, { exact: true })).toBeVisible();
      await expect(drawer.getByRole("link", { name: tr(locale, "Account & security"), exact: true })).toBeVisible();
      await expect(drawer.getByRole("button", { name: tr(locale, "Switch language to Arabic"), exact: true })).toBeVisible();
      await expect(drawer.getByRole("button", { name: tr(locale, "Log out"), exact: true })).toBeVisible();
      await expect(drawer.getByText(tr(locale, "Powered by Fleetora"), { exact: true })).toBeVisible();
    });

    test("the banner slot sits directly under the header and holds the subscription banner", async ({ page }) => {
      sessionUser = user("COMPANY_ADMIN", { subscription: { phase: "GRACE", endsOn: "2026-12-01", graceEndsOn: "2026-12-08", readOnlySince: "2026-12-09" } });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/app");
      const slot = page.getByTestId("banner-slot");
      await expect(slot.getByRole("status")).toBeVisible();
      const [bar, area] = await Promise.all([rect(header(page)), rect(slot)]);
      expect(Math.abs(area.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
    });

    test("the browser tab is named after the company", async ({ page }) => {
      await page.goto("/app");
      await expect(page).toHaveTitle(`${tr(locale, "Overview")} | ${companyName}`);
    });
  });
}

test("the browser tab stays Fleetora on the sign-in page", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/login");
  await expect(page).toHaveTitle(/\| Fleetora$|^Fleetora$/);
});
