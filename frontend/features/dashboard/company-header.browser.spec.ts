import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { translate } from "@/lib/i18n";

// OD-219 / UI-00: the company app header is company-first. The sidebar keeps the Fleetora
// mark without the word "Fleetora"; the header starts with the company mark and name, then
// the page title; its end holds only the language control.
const companyName = "Amina Logistics";
let sessionUser: Record<string, unknown>;
const companyUser = (company: Record<string, unknown> = {}) => ({
  id: "user-1",
  name: "Amina Hassan",
  email: "amina@example.com",
  role: "COMPANY_ADMIN",
  orgId: "company-1",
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
  sessionUser = companyUser();
  await context.addCookies([{ name: "fleetora_access", value: "company-header-fixture", url: "http://localhost:3100", httpOnly: true }]);
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});
test.afterAll(async () => { backend.closeAllConnections(); await new Promise<void>(resolve => backend.close(() => resolve())); });

const header = (page: Page) => page.locator("header");
const box = async (locator: ReturnType<Page["locator"]>) => {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("Expected the element to be laid out");
  return rect;
};
/** Distance from the start edge of the page: left in LTR, right in RTL. */
const fromStart = (locale: "en" | "ar", rect: { x: number; width: number }, viewport: number) => locale === "en" ? rect.x : viewport - (rect.x + rect.width);

for (const locale of ["en", "ar"] as const) {
  test(`sidebar shows the Fleetora mark without the word Fleetora in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app");
    const sidebar = page.getByRole("complementary");
    await expect(sidebar.getByRole("img", { name: "Fleetora", exact: true })).toBeVisible();
    await expect(sidebar.getByText("Fleetora", { exact: true })).toHaveCount(0);
    // OD-216: the sidebar carries no company identity.
    await expect(sidebar.getByText(companyName, { exact: true })).toHaveCount(0);
  });

  test(`mobile navigation shows the Fleetora mark without the word Fleetora in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/app");
    await page.getByRole("button", { name: translate(locale, "Open navigation"), exact: true }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("img", { name: "Fleetora", exact: true })).toBeVisible();
    await expect(drawer.getByText("Fleetora", { exact: true })).toHaveCount(0);
  });

  for (const width of [1440, 1024]) {
    test(`header starts with the company mark and name, then the page title, and ends with the language control in ${locale} at ${width}px`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/app/parcels");
      await expect(header(page)).toHaveCSS("height", "64px");
      const chip = header(page).getByTestId("company-chip");
      const title = header(page).getByRole("heading", { level: 1 });
      const language = header(page).getByRole("button", { name: translate(locale, "Language"), exact: true });
      await expect(chip).toContainText(companyName);
      await expect(title).toBeVisible();
      const [chipBox, titleBox, languageBox] = await Promise.all([box(chip), box(title), box(language)]);
      expect(fromStart(locale, chipBox, width)).toBeLessThan(fromStart(locale, titleBox, width));
      expect(fromStart(locale, titleBox, width)).toBeLessThan(fromStart(locale, languageBox, width));
      // The company is no longer a side detail at the end of the header.
      expect(fromStart(locale, chipBox, width)).toBeLessThan(width / 3);
      // Only the language control sits after the title.
      const afterTitle = await header(page).evaluate((element, args) => {
        const start = (node: Element) => { const r = node.getBoundingClientRect(); return args.locale === "en" ? r.left : args.width - r.right; };
        const title = element.querySelector("h1")!.getBoundingClientRect();
        const titleEnd = args.locale === "en" ? title.right : args.width - title.left;
        return Array.from(element.querySelectorAll("button, a, [role=button]")).filter(node => node.checkVisibility() && start(node) >= titleEnd - 1).map(node => node.getAttribute("aria-label") ?? node.textContent);
      }, { locale, width });
      expect(afterTitle).toEqual([translate(locale, "Language")]);
    });
  }

  test(`header company name is one truncating line, without the city or an Active badge in ${locale}`, async ({ page, context }) => {
    sessionUser = companyUser({ name: "Al Quds Regional Freight and Last Mile Distribution Company for Palestine" });
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app");
    const chip = header(page).getByTestId("company-chip");
    const name = chip.getByTestId("company-chip-name");
    await expect(name).toBeVisible();
    await expect(name).toHaveCSS("text-overflow", "ellipsis");
    expect((await box(name)).height).toBeLessThanOrEqual(24);
    await expect(chip).toHaveAttribute("title", "Al Quds Regional Freight and Last Mile Distribution Company for Palestine");
    await expect(header(page).getByTestId("company-chip-city")).toHaveCount(0);
    await expect(header(page).getByText(locale === "en" ? "Active" : "نشطة", { exact: true })).toHaveCount(0);
  });

  test(`header shows the status badge while the company is not active in ${locale}`, async ({ page, context }) => {
    sessionUser = companyUser({ approvalStatus: "PENDING" });
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app");
    await expect(header(page).getByText(locale === "en" ? "Pending approval" : "بانتظار الموافقة", { exact: true })).toBeVisible();
  });

  test(`at 390px the navigation button leads, the company mark stays and the name text is hidden in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/app/parcels");
    const nav = header(page).getByRole("button", { name: translate(locale, "Open navigation"), exact: true });
    const chip = header(page).getByTestId("company-chip");
    const title = header(page).getByRole("heading", { level: 1 });
    const language = header(page).getByRole("button", { name: translate(locale, "Language"), exact: true });
    await expect(chip).toBeVisible();
    await expect(chip.getByTestId("company-logo")).toBeVisible();
    await expect(chip.getByTestId("company-chip-name")).toBeHidden();
    // The mark is the company menu button and still names the company.
    await expect(chip).toHaveAccessibleName(locale === "ar" ? `قائمة الشركة: ${companyName}` : `Company menu: ${companyName}`);
    const [navBox, chipBox, titleBox, languageBox] = await Promise.all([box(nav), box(chip), box(title), box(language)]);
    const order = [navBox, chipBox, titleBox, languageBox].map(rect => fromStart(locale, rect, 390));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(Math.min(navBox.width, navBox.height, chipBox.height, languageBox.height)).toBeGreaterThanOrEqual(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`the browser tab is named after the company for a signed-in company user in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.goto("/app");
    await expect(page).toHaveTitle(`${translate(locale, "Overview")} | ${companyName}`);
  });
}

test("the browser tab stays Fleetora on the sign-in page", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/login");
  await expect(page).toHaveTitle(/\| Fleetora$|^Fleetora$/);
  await expect(page).not.toHaveTitle(new RegExp(companyName));
});

test("the browser tab stays Fleetora in the platform console", async ({ page }) => {
  sessionUser = { id: "admin-1", name: "Fleetora Administrator", email: null, role: "PLATFORM_ADMIN", orgId: null, company: null };
  await page.goto("/platform");
  await expect(page).toHaveTitle(/Fleetora/);
});
