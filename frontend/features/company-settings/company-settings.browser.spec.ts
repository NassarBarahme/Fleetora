import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { localityFixture } from "@/tests/fixtures/localities";

/** Evidence capture only when the screenshot env is set. */
async function shot(page: Page, name: string) {
  const root = process.env.FLEETORA_D2_SCREENSHOT_ROOT, stage = process.env.FLEETORA_D2_SCREENSHOT_STAGE;
  if (!root || !stage) return;
  await mkdir(path.join(root, stage), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, stage, `${name}.png`), animations: "disabled", caret: "initial", fullPage: true });
}

const companyId = "company-settings-fixture";
let server: Server;
let role: "COMPANY_ADMIN" | "ACCOUNTANT" = "COMPANY_ADMIN";
let phase: "ACTIVE" | "GRACE" | "READ_ONLY" = "ACTIVE";
let patches: Record<string, unknown>[] = [];
let patchStatus = 200;
let usageStatus = 200;
let usageReads = 0;
let hqReads = 0;
const baseCompany = () => ({
  id: companyId, name: "Fixture Logistics", phone: "0591234567", address: "Al-Irsal Street, Ramallah", approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE",
  rejectionReason: null, email: null, website: null, taxNumber: null, currency: "ILS", platformPlan: { nameAr: "النمو", nameEn: "Growth", version: 2 }, revision: 1, createdAt: "2026-11-27T00:00:00Z", updatedAt: "2026-11-27T00:00:00Z",
});
const usage = () => ({
  companyId, month: { month: "2026-12", from: "2026-11-30T22:00:00Z", to: "2026-12-31T22:00:00Z" },
  items: [
    { key: "drivers", limitKey: "maxDrivers", used: 4, limit: 5, level: "NEAR" },
    { key: "staffUsers", limitKey: "maxStaffUsers", used: 1, limit: 3, level: "OK" },
    { key: "merchants", limitKey: "maxMerchants", used: 0, limit: null, level: "UNLIMITED" },
    { key: "parcelsThisMonth", limitKey: "maxParcelsPerMonth", used: 12, limit: 12, level: "AT_LIMIT" },
  ],
});
let profile: Record<string, unknown> = baseCompany();
const headquarters = { latitude: 31.9038, longitude: 35.2034, address: null, locality: "Ramallah", street: "Al-Irsal Street", landmark: "Opposite the municipality", revision: 1, updatedAt: "2026-11-28T10:00:00.000Z" };

test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const respond = (data: unknown) => response.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session")
      return respond({ id: "settings-user", name: "Fixture admin", email: "admin@example.invalid", role, orgId: companyId,
        company: { id: companyId, name: String(profile.name), currency: "ILS", approvalStatus: "ACTIVE", subscription: { phase, endsOn: phase === "ACTIVE" ? "2099-12-31" : "2026-10-01", graceEndsOn: null, readOnlySince: phase === "READ_ONLY" ? "2026-10-09" : null } } });
    if (url.pathname === "/company/profile" && request.method === "GET") return respond({ company: profile });
    if (url.pathname === "/company/profile" && request.method === "PATCH") {
      patches.push(JSON.parse(raw) as Record<string, unknown>);
      if (patchStatus !== 200) {
        // A conflict means another session saved first: the stored company moved on.
        if (patchStatus === 409) profile = { ...profile, name: "Changed elsewhere", revision: Number(profile.revision) + 1 };
        response.writeHead(patchStatus).end(JSON.stringify({ success: false }));
        patchStatus = 200;
        return;
      }
      const body = JSON.parse(raw) as Record<string, unknown>;
      profile = { ...profile, ...body, phone: body.phone || null, address: body.address || null, email: body.email || null, website: body.website || null, taxNumber: body.taxNumber || null, revision: Number(profile.revision) + 1 };
      return respond({ company: profile });
    }
    if (url.pathname === "/company/usage") {
      usageReads += 1;
      if (usageStatus !== 200) { response.writeHead(usageStatus).end("{}"); return; }
      return respond(usage());
    }
    if (url.pathname === "/companies/me/headquarters" && request.method === "GET") { hqReads += 1; return respond({ companyId, headquarters }); }
    const locality = localityFixture(url);
    if (locality !== undefined) return respond(locality);
    response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(3101, "127.0.0.1", resolve); });
});
test.afterAll(async () => { if (server?.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
test.beforeEach(async ({ context, page }) => {
  role = "COMPANY_ADMIN"; phase = "ACTIVE"; profile = baseCompany(); patches = []; patchStatus = 200; usageStatus = 200; usageReads = 0; hqReads = 0;
  await context.addCookies([{ name: "fleetora_access", value: "settings-ui-fixture", url: "http://localhost:3100" }, { name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://tiles.openfreemap.org/**", (route) => new URL(route.request().url()).pathname === "/styles/liberty"
    ? route.fulfill({ json: { version: 8, sources: { fixture: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "OpenFreeMap © OpenMapTiles © OpenStreetMap" } }, layers: [{ id: "background", type: "background", paint: { "background-color": "#f5f3ee" } }] } })
    : route.fulfill({ status: 204 }));
});

const bar = (page: Page) => page.getByRole("region", { name: "You have unsaved changes" });

test("OD-211 the header shows the logo, the company name under the shell title, its status and plan", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  const header = page.getByTestId("settings-header");
  await expect(header.getByRole("heading", { level: 2, name: "Fixture Logistics" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Company settings");
  await expect(header.getByText("Active", { exact: true })).toBeVisible();
  await expect(header.getByText("Growth")).toBeVisible();
  await expect(header.getByTestId("company-logo")).toBeVisible();
});

test("OD-211 desktop lists Branding, Profile, Headquarters and Subscription (no Operations or Notifications) and every card is on the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  await expect(nav.getByRole("link")).toHaveText(["Branding", "Profile", "Headquarters", "Subscription"]);
  for (const name of ["Branding", "Profile", "Headquarters", "Subscription"]) await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await expect(page.getByText(/Operations|Notifications/)).toHaveCount(0);
  await nav.getByRole("link", { name: "Subscription" }).click();
  await expect(page).toHaveURL(/#subscription$/);
  await expect(nav.getByRole("link", { name: "Subscription" })).toHaveAttribute("aria-current", "true");
  await shot(page, "settings-en-1440");
});

test("OD-211 at 390px the sections become tabs, one panel at a time, and the hash selects the tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/settings#subscription");
  const tabs = page.getByRole("tablist", { name: "Settings sections" });
  await expect(tabs.getByRole("tab")).toHaveText(["Branding", "Profile", "Headquarters", "Subscription"]);
  await expect(tabs.getByRole("tab", { name: "Subscription" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 2, name: "Subscription", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Profile", exact: true })).toHaveCount(0);
  await tabs.getByRole("tab", { name: "Profile" }).click();
  await expect(page.getByLabel("Company name")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "settings-en-390");
});

test("OD-25 the #headquarters link and the header user menu still open the headquarters editor, also from another tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/settings#headquarters");
  await expect(page.getByRole("tab", { name: "Headquarters" })).toHaveAttribute("aria-selected", "true");
  const dialog = page.getByRole("dialog", { name: "Company headquarters" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  // OD-220: below 1024px the user menu is in the mobile navigation, so the menu path is checked on desktop.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await page.getByRole("banner").getByRole("button", { name: /^Account menu:/ }).click();
  await page.getByRole("menuitem", { name: "Headquarters" }).click();
  await expect(page.getByRole("dialog", { name: "Company headquarters" })).toBeVisible();
});

test("OD-218 the headquarters map is large and fills the card, with the address and coordinates beneath it", async ({ page }) => {
  for (const [width, minHeight] of [[1440, 256], [390, 208]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(width < 768 ? "/app/settings#subscription" : "/app/settings");
    if (width < 768) await page.getByRole("tab", { name: "Headquarters" }).click();
    const card = page.getByRole("region", { name: "Headquarters", exact: true });
    const map = card.getByTestId("hq-map");
    await expect(map).toBeVisible();
    const [cardBox, mapBox] = [await card.boundingBox(), await map.boundingBox()];
    expect(mapBox!.height, `map height at ${width}`).toBeGreaterThanOrEqual(minHeight);
    expect(mapBox!.width, `map width at ${width}`).toBeGreaterThanOrEqual(cardBox!.width * 0.85);
    await expect(card.getByText("Ramallah, Al-Irsal Street, Opposite the municipality")).toBeVisible();
    await expect(card.getByText("31.903800, 35.203400")).toBeVisible();
    const below = await card.getByText("31.903800, 35.203400").boundingBox();
    expect(below!.y).toBeGreaterThan(mapBox!.y + mapBox!.height - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 1440) await shot(page, "settings-hq-en-1440");
  }
});

test("OD-211 editing shows the sticky save bar; Discard restores the saved values and hides it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await expect(bar(page)).toHaveCount(0);
  const name = page.getByLabel("Company name");
  await name.fill("Renamed Logistics");
  await expect(bar(page)).toBeVisible();
  await name.fill("  Fixture Logistics ");
  await expect(bar(page)).toHaveCount(0);
  await name.fill("Renamed Logistics");
  await bar(page).getByRole("button", { name: "Discard" }).click();
  await expect(name).toHaveValue("Fixture Logistics");
  await expect(bar(page)).toHaveCount(0);
});

test("OD-211 saving sends the trimmed fields with the revision, then hides the bar and confirms", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await page.getByLabel("Company name").fill("  Renamed Logistics ");
  await page.getByLabel("Company phone").fill("");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Company profile saved.")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  expect(patches).toEqual([{ name: "Renamed Logistics", phone: "", address: "Al-Irsal Street, Ramallah", email: "", website: "", taxNumber: "", revision: 1 }]);
  await expect(page.getByLabel("Company name")).toHaveValue("Renamed Logistics");
  await expect(page.getByTestId("settings-header").getByRole("heading", { level: 2 })).toHaveText("Renamed Logistics");
});

test("OD-212 email, website and tax number are saved with the profile and shown after saving", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await expect(page.getByLabel("Company email")).toHaveValue("");
  await page.getByLabel("Company email").fill(" Info@Fixture.example ");
  await page.getByLabel("Website").fill("https://fixture.example/about");
  await page.getByLabel("Tax number").fill("IL 514-123/7");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Company profile saved.")).toBeVisible();
  expect(patches).toEqual([{ name: "Fixture Logistics", phone: "0591234567", address: "Al-Irsal Street, Ramallah", email: "Info@Fixture.example", website: "https://fixture.example/about", taxNumber: "IL 514-123/7", revision: 1 }]);
  await expect(page.getByLabel("Website")).toHaveValue("https://fixture.example/about");
  await expect(page.getByLabel("Tax number")).toHaveAttribute("dir", "ltr");
  await expect(page.getByLabel("Website")).toHaveAttribute("dir", "ltr");
  await expect(page.getByLabel("Company email")).toHaveAttribute("dir", "ltr");
  await expect(bar(page)).toHaveCount(0);
});

test("OD-212 a malformed email, a non-http website and a tax number with symbols are explained and nothing is sent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await page.getByLabel("Company email").fill("not-an-email");
  await page.getByLabel("Website").fill("ftp://fixture.example");
  await page.getByLabel("Tax number").fill("<script>");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a valid email address, like name@company.com.")).toBeVisible();
  await expect(page.getByText("Enter a web address that starts with http:// or https://.")).toBeVisible();
  await expect(page.getByText("Use letters, digits, spaces and - . / _ only.")).toBeVisible();
  for (const label of ["Company email", "Website", "Tax number"]) await expect(page.getByLabel(label)).toHaveAttribute("aria-invalid", "true");
  expect(patches).toEqual([]);
});

test("an invalid name is explained next to the field and nothing is sent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await page.getByLabel("Company name").fill("A");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Use at least 2 characters.")).toBeVisible();
  await expect(page.getByLabel("Company name")).toHaveAttribute("aria-invalid", "true");
  expect(patches).toEqual([]);
});

test("OD-211 a 409 loads the latest company into the form with a notice and drops the stale draft", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  patchStatus = 409;
  await page.getByLabel("Company name").fill("My stale edit");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "changed in another session" })).toBeVisible();
  await expect(page.getByLabel("Company name")).toHaveValue("Changed elsewhere");
  await expect(bar(page)).toHaveCount(0);
  // Only the reviewed revision is saved next.
  await page.getByLabel("Company name").fill("Reviewed edit");
  await bar(page).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Company profile saved.")).toBeVisible();
  expect(patches.at(-1)).toMatchObject({ name: "Reviewed edit", revision: 2 });
});

test("OD-211 leaving with unsaved changes asks first: the browser prompt and an in-app confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  const prompts = () => page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; });
  expect(await prompts()).toBe(false);
  await page.getByLabel("Company name").fill("Unsaved name");
  expect(await prompts()).toBe(true);
  const link = page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Parcels", exact: true });
  await link.click();
  const dialog = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(/\/app\/settings/);
  await expect(page.getByLabel("Company name")).toHaveValue("Unsaved name");
  // Section navigation on the same page is never interrupted.
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Subscription" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await link.click();
  await page.getByRole("dialog", { name: "Discard unsaved changes?" }).getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(/\/app\/parcels/);
});

test("OD-213 the Subscription section shows the plan, end date, phase and usage meters from the server", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  const section = page.getByRole("region", { name: "Subscription" });
  await expect(section.getByText("Growth")).toBeVisible();
  await expect(section.getByText("31/12/2099")).toBeVisible();
  await expect(section.getByText("Active", { exact: true })).toBeVisible();
  const drivers = section.getByRole("meter", { name: "Active drivers" });
  await expect(drivers).toHaveAttribute("aria-valuenow", "4");
  await expect(section.getByText("Near limit")).toBeVisible();
  await expect(section.getByText("At or over limit")).toBeVisible();
  await expect(section.getByText("Unlimited")).toBeVisible();
  // Read-only: no inputs inside the subscription card.
  await expect(section.locator("input, textarea, select")).toHaveCount(0);
});

test("OD-213 a usage failure is explained with a retry and the rest of the page keeps working", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  usageStatus = 503;
  await page.goto("/app/settings");
  const section = page.getByRole("region", { name: "Subscription" });
  await expect(section.getByText("Usage could not be loaded")).toBeVisible();
  await expect(section.getByText("Growth")).toBeVisible();
  usageStatus = 200;
  await section.getByRole("button", { name: "Retry" }).click();
  await expect(section.getByRole("meter", { name: "Active drivers" })).toBeVisible();
});

test("OD-97 a READ_ONLY company sees the profile as read-only and cannot raise the save bar", async ({ page }) => {
  phase = "READ_ONLY";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await expect(page.getByLabel("Company name")).toBeDisabled();
  await expect(page.getByText("The company is read-only, so its details cannot be changed.")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
});

test("staff roles get no access and the company is never read", async ({ page }) => {
  role = "ACCOUNTANT";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await expect(page.getByLabel("Company name")).toHaveCount(0);
  expect(usageReads).toBe(0);
  expect(hqReads).toBe(0);
});

test("Arabic: RTL direction, Arabic section names and the same behavior at 390px", async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/settings");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("navigation", { name: "أقسام الإعدادات" }).getByRole("link")).toHaveText(["الهوية", "بيانات الشركة", "المقر", "الاشتراك"]);
  await page.getByLabel("اسم الشركة").fill("اسم جديد");
  await expect(page.getByRole("region", { name: "لديك تغييرات غير محفوظة" })).toBeVisible();
  await shot(page, "settings-ar-1440");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("tablist", { name: "أقسام الإعدادات" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "settings-ar-390");
});
