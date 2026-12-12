import { expect, test, type Locator, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { translate, type TranslationKey } from "@/lib/i18n";

// OD-220: header search (shared Combobox, grouped, `/` and Ctrl+K) and the "New requests" badge.
const parcelId = "00000000-0000-4000-8000-000000000001";
const merchantId = "00000000-0000-4000-8000-000000000002";
const driverId = "00000000-0000-4000-8000-000000000003";
let role: string;
let searchCalls: string[];
let countsCalls: number;
let counts: { parcelChanges: number | null; settlements: number | null; total: number };
let searchStatus: number;
let backend: Server;
const user = () => ({ id: "user-1", name: "Amina Hassan", email: null, role, orgId: "company-1", company: { id: "company-1", name: "Amina Logistics", currency: "ILS" } });

test.beforeAll(async () => {
  backend = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const send = (status: number, data: unknown) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ success: status < 400, data }));
    if (url.pathname === "/auth/session") return send(200, user());
    if (url.pathname === "/search") {
      searchCalls.push(url.searchParams.get("q") ?? "");
      if (searchStatus !== 200) return send(searchStatus, {});
      const warehouse = role === "WAREHOUSE";
      return send(200, {
        companyId: "company-1",
        parcels: [{ id: parcelId, trackingNumber: "1234567897", recipientName: "Rima Odeh", recipientPhone: "+970599300301", status: "CREATED" }],
        merchants: warehouse ? null : [{ id: merchantId, name: "Alpha Trading", phone: "0591111111" }],
        drivers: warehouse ? null : [{ id: driverId, name: "Mona Driver", phone: "+970599100203" }],
      });
    }
    if (url.pathname === "/parcel-requests/counts") { countsCalls += 1; return send(200, { companyId: "company-1", ...counts }); }
    return send(503, {});
  });
  await new Promise<void>((resolve, reject) => { backend.once("error", reject); backend.listen(3101, "127.0.0.1", resolve); });
});
test.afterAll(async () => { backend.closeAllConnections(); await new Promise<void>(resolve => backend.close(() => resolve())); });
test.beforeEach(async ({ context, page }) => {
  role = "COMPANY_ADMIN"; searchCalls = []; countsCalls = 0; counts = { parcelChanges: 2, settlements: 1, total: 3 }; searchStatus = 200;
  await context.addCookies([{ name: "fleetora_access", value: "search-fixture", url: "http://localhost:3100", httpOnly: true }]);
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

const tr = (locale: "en" | "ar", key: TranslationKey) => translate(locale, key);
const field = (page: Page, locale: "en" | "ar") => page.getByRole("combobox", { name: tr(locale, "Search parcels, merchants and drivers"), exact: true });
const badge = (page: Page, locale: "en" | "ar") => page.getByRole("link", { name: new RegExp(`^${tr(locale, "New requests")}`) });
const rect = async (locator: Locator) => { const box = await locator.boundingBox(); if (!box) throw new Error("Not laid out"); return box; };
async function open(page: Page, locale: "en" | "ar", width = 1440) {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

for (const locale of ["en", "ar"] as const) {
  test(`typing groups parcels, merchants and drivers and never navigates; choosing opens the record (${locale})`, async ({ page }) => {
    await open(page, locale);
    const search = field(page, locale);
    await search.fill("alpha");
    const popup = page.getByRole("listbox");
    for (const heading of ["Parcels", "Merchants", "Drivers"] as const) await expect(popup.getByText(tr(locale, heading), { exact: true })).toBeVisible();
    await expect(popup.getByRole("option")).toHaveCount(3);
    await expect(page).toHaveURL(/\/app$/);
    expect(searchCalls).toEqual(["alpha"]);
    await popup.getByRole("option", { name: /Alpha Trading/ }).click();
    await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  });
}

test("a parcel opens its page and a driver opens the drivers list seeded with the name", async ({ page }) => {
  await open(page, "en");
  await field(page, "en").fill("rima");
  await page.getByRole("option", { name: /1234567897/ }).click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  await open(page, "en");
  await field(page, "en").fill("mona");
  await page.getByRole("option", { name: /Mona Driver/ }).click();
  await expect(page).toHaveURL(/\/app\/drivers\?search=Mona%20Driver$/);
});

test("fewer than two characters shows a hint and asks the server nothing", async ({ page }) => {
  await open(page, "en");
  const search = field(page, "en");
  await search.click();
  await expect(page.getByText(tr("en", "Type at least two characters to search."), { exact: true })).toBeVisible();
  await search.fill("a");
  await expect(page.getByText(tr("en", "Type at least two characters to search."), { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(searchCalls).toEqual([]);
});

test("a failed search says so instead of showing no results", async ({ page }) => {
  searchStatus = 503;
  await open(page, "en");
  await field(page, "en").fill("alpha");
  await expect(page.getByText(tr("en", "Search is temporarily unavailable. Try again."), { exact: true })).toBeVisible();
});

test("/ and Ctrl+K focus the search, but never while typing in another input", async ({ page }) => {
  await open(page, "en");
  const search = field(page, "en");
  await page.locator("main").click();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await page.locator("main").click();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.id = "other-input"; input.setAttribute("aria-label", "Other input");
    document.querySelector("main")?.append(input);
  });
  const other = page.locator("#other-input");
  await other.focus();
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await expect(other).toBeFocused();
  await expect(other).toHaveValue("/");
});

test("warehouse staff search parcels only and never request the pending count", async ({ page }) => {
  role = "WAREHOUSE";
  await open(page, "en");
  await field(page, "en").fill("1234");
  const popup = page.getByRole("listbox");
  await expect(popup.getByText("Parcels", { exact: true })).toBeVisible();
  await expect(popup.getByText("Merchants", { exact: true })).toHaveCount(0);
  await expect(popup.getByText("Drivers", { exact: true })).toHaveCount(0);
  await expect(badge(page, "en")).toHaveCount(0);
  expect(countsCalls).toBe(0);
});

for (const allowed of ["COMPANY_ADMIN", "OPERATIONS", "ACCOUNTANT"]) {
  test(`${allowed} sees the New requests count, capped at 99+, hidden at zero`, async ({ page }) => {
    role = allowed;
    await open(page, "en");
    await expect(badge(page, "en")).toHaveAccessibleName("New requests: 3");
    await expect(badge(page, "en")).toHaveAttribute("href", "/app/requests");
    await expect(badge(page, "en")).toHaveText(/3/);
    counts = { parcelChanges: 90, settlements: 30, total: 120 };
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(badge(page, "en")).toHaveText(/99\+/);
    counts = { parcelChanges: 0, settlements: 0, total: 0 };
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(badge(page, "en")).toHaveCount(0);
  });
}

test("the count refreshes every 60 seconds without a reload", async ({ page }) => {
  await page.clock.install();
  await open(page, "en");
  await expect(badge(page, "en")).toHaveAccessibleName("New requests: 3");
  const before = countsCalls;
  counts = { parcelChanges: 5, settlements: 1, total: 6 };
  await page.clock.fastForward(59_000);
  expect(countsCalls).toBe(before);
  await page.clock.fastForward(2_000);
  await expect(badge(page, "en")).toHaveAccessibleName("New requests: 6");
});

for (const locale of ["en", "ar"] as const) for (const width of [1440, 1024]) {
  test(`the search sits between the title and the end controls without overlap (${locale}, ${width}px)`, async ({ page }) => {
    await open(page, locale, width);
    await expect(badge(page, locale)).toBeVisible();
    const title = await rect(page.locator("header h1"));
    const search = await rect(field(page, locale));
    const ends = await rect(badge(page, locale));
    const startEdge = (box: { x: number; width: number }) => locale === "en" ? box.x : width - box.x - box.width;
    const endEdge = (box: { x: number; width: number }) => locale === "en" ? box.x + box.width : width - box.x;
    expect(endEdge(title)).toBeLessThanOrEqual(startEdge(search) + 1);
    expect(endEdge(search)).toBeLessThanOrEqual(startEdge(ends) + 1);
    expect(search.width).toBeGreaterThanOrEqual(240);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const locale of ["en", "ar"] as const) {
  test(`at 390px the search is an icon that opens a dialog, and the count is in the navigation (${locale})`, async ({ page }) => {
    await open(page, locale, 390);
    await expect(field(page, locale)).toBeHidden();
    const header = page.locator("header");
    await expect(header.getByRole("button", { name: tr(locale, "Open navigation"), exact: true })).toBeVisible();
    await expect(header.getByRole("link", { name: tr(locale, "+ New parcel"), exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const trigger = header.getByRole("button", { name: tr(locale, "Open search"), exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: tr(locale, "Search parcels, merchants and drivers") });
    await expect(dialog).toBeVisible();
    await expect(field(page, locale)).toBeFocused();
    await field(page, locale).fill("alpha");
    await dialog.getByRole("option", { name: /Alpha Trading/ }).click();
    await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
    await expect(dialog).toBeHidden();
    await page.goto("/app");
    await header.getByRole("button", { name: tr(locale, "Open navigation"), exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: new RegExp(`^${tr(locale, "New requests")}`) })).toHaveAccessibleName(`${tr(locale, "New requests")}: 3`);
  });
}
