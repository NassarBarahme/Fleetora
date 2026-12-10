import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Headquarters } from "@/features/fleet/fleet.types";
import { localityFixture } from "@/tests/fixtures/localities";

/** Evidence capture only when the screenshot env is set; works with a dialog or menu open. */
async function shot(page: Page, name: string) {
  const root = process.env.FLEETORA_D2_SCREENSHOT_ROOT, stage = process.env.FLEETORA_D2_SCREENSHOT_STAGE;
  if (!root || !stage) return;
  await mkdir(path.join(root, stage), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(root, stage, `${name}.png`), animations: "disabled", caret: "initial" });
}
const companyId = "company-hq-fixture";
const longName = "شركة فلسطين المتقدمة للنقل والخدمات اللوجستية والتوزيع في جميع المحافظات";
let server: Server;
let role: "COMPANY_ADMIN" | "ACCOUNTANT" | "OPERATIONS" | "WAREHOUSE" | "MERCHANT";
let companyName: string;
let headquarters: Headquarters | null;
let patches: Record<string, unknown>[];
let headquartersReads: number;
let patchStatus: number;
let readStatus: number;
let readGate: Promise<void> | null;
let releaseRead: () => void;
let formAudit = false;
const company = () => ({ id: companyId, name: companyName, phone: "0591234567", address: "Company address", approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, revision: 1, createdAt: "2026-11-27T00:00:00Z", updatedAt: "2026-11-27T00:00:00Z" });
const saved = (overrides: Partial<Headquarters> = {}): Headquarters => ({ latitude: 31.9038, longitude: 35.2034, address: null, locality: "Ramallah", street: "Al-Irsal Street", landmark: "Opposite the municipality", revision: 1, updatedAt: "2026-11-28T10:00:00.000Z", ...overrides });

test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const respond = (data: unknown) => response.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session")
      return respond({ id: "hq-user", name: "Fixture admin", email: "admin@example.invalid", role, orgId: companyId, company: { id: companyId, name: companyName, currency: "ILS", approvalStatus: "ACTIVE" } });
    if (url.pathname === "/company/profile") return respond({ company: company() });
    const locality = localityFixture(url);
    if (locality !== undefined) return respond(locality);
    if (formAudit) {
      if (url.pathname === "/company/staff") return respond({ companyId, members: [], invitations: [] });
      if (url.pathname === "/drivers/counts") return respond({ companyId, total: 0, counts: { ACTIVE: 0, SUSPENDED: 0, NO_VEHICLE: 0, APP_NOT_ACTIVATED: 0 } });
      if (["/drivers", "/vehicles", "/warehouses", "/merchants/business"].includes(url.pathname))
        return respond({ companyId, items: [], page: 1, pageSize: 20, hasNext: false });
      if (url.pathname === "/parcels/config") return respond({ companyId, capabilities: { view: true, manageMerchants: true, manageParcels: true, viewFinance: true }, transitions: {}, currencies: ["ILS"] });
      if (url.pathname === "/merchants/business/counts") return respond({ companyId, total: 0, counts: { ACTIVE: 0, PENDING_ACTIVATION: 0, NO_INVITATION: 0, PAUSED: 0 } });
    }
    if (url.pathname === "/companies/me/headquarters" && request.method === "GET") {
      headquartersReads += 1;
      // OD-38: every staff role reads HQ; merchants do not.
      if (role === "MERCHANT") { response.writeHead(403).end("{}"); return; }
      if (readGate) await readGate;
      if (readStatus !== 200) { response.writeHead(readStatus).end("{}"); return; }
      return respond({ companyId, headquarters });
    }
    if (url.pathname === "/companies/me/headquarters" && request.method === "PATCH") {
      if (role !== "COMPANY_ADMIN") { response.writeHead(403).end("{}"); return; }
      const body = JSON.parse(raw) as Record<string, unknown>;
      patches.push(body);
      if (patchStatus !== 200) {
        // A 409 means another session saved first: the stored location and revision moved on.
        if (patchStatus === 409 && headquarters) headquarters = { ...headquarters, latitude: 31.9100, longitude: 35.2160, locality: "Al-Bireh", street: null, landmark: "Changed in another session", revision: headquarters.revision + 1 };
        response.writeHead(patchStatus).end("{}");
        // One conflict per request: the other session has finished saving.
        patchStatus = 200;
        return;
      }
      headquarters = { latitude: Number(body.latitude), longitude: Number(body.longitude), address: body.address as string | null, locality: body.locality as string | null, street: body.street as string | null, landmark: body.landmark as string | null, revision: (headquarters?.revision ?? 0) + 1, updatedAt: new Date().toISOString() };
      return respond({ companyId, headquarters });
    }
    response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(3101, "127.0.0.1", resolve); });
});
test.afterAll(async () => { if (server?.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
test.beforeEach(async ({ context, page }) => {
  formAudit = false;
  role = "COMPANY_ADMIN"; companyName = "Fixture Logistics"; headquarters = null; patches = []; headquartersReads = 0; patchStatus = 200; readStatus = 200; readGate = null;
  await context.addCookies([{ name: "fleetora_access", value: "hq-ui-fixture", url: "http://localhost:3100" }, { name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://tiles.openfreemap.org/**", route => new URL(route.request().url()).pathname === "/styles/liberty"
    ? route.fulfill({ json: { version: 8, sources: { fixture: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "OpenFreeMap © OpenMapTiles © OpenStreetMap" } }, layers: [{ id: "background", type: "background", paint: { "background-color": "#f5f3ee" } }] } })
    : route.fulfill({ status: 204 }));
});

const copy = {
  en: { set: "Set headquarters", edit: "Edit headquarters", dialog: "Company headquarters", search: "Search city or town", near: "Near Ramallah", city: "City or town", street: "Area or street", landmark: "Nearby landmark", save: "Save location", cancel: "Cancel", saved: "Headquarters saved.", manual: "Enter coordinates manually", latitude: "Latitude", longitude: "Longitude", locate: "Use my current location", discard: "Discard unsaved changes?", keep: "Keep editing", discardButton: "Discard changes", query: "Ramal", option: "Ramallah", settings: "Company settings", hq: "Headquarters", menu: /^Company menu:/ },
  ar: { set: "تحديد المقر", edit: "تعديل المقر", dialog: "مقر الشركة", search: "ابحث عن مدينة أو بلدة", near: "بالقرب من رام الله", city: "المدينة أو البلدة", street: "المنطقة أو الشارع", landmark: "معلم قريب", save: "حفظ الموقع", cancel: "إلغاء", saved: "تم حفظ المقر.", manual: "إدخال الإحداثيات يدويًا", latitude: "خط العرض", longitude: "خط الطول", locate: "استخدم موقعي الحالي", discard: "تجاهل التغييرات غير المحفوظة؟", keep: "متابعة التعديل", discardButton: "تجاهل التغييرات", query: "رام الل", option: "رام الله", settings: "إعدادات الشركة", hq: "المقر", menu: /^قائمة الشركة:/ },
} as const;

async function openDialog(page: Page, locale: "en" | "ar", existing = false) {
  await page.goto("/app/settings");
  // OD-211: below 768px the settings sections are tabs, so Headquarters is one tab away.
  if ((page.viewportSize()?.width ?? 1440) < 768) await page.getByRole("tab", { name: copy[locale].hq, exact: true }).click();
  await page.getByRole("button", { name: existing ? copy[locale].edit : copy[locale].set, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: copy[locale].dialog });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Loading map|جاري تحميل الخريطة/)).toHaveCount(0);
  return dialog;
}

for (const locale of ["en", "ar"] as const) for (const width of [1440, 390]) {
  test(`OD-25 search, address parts, save, toast, card and header city in ${locale} at ${width}px`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    const dialog = await openDialog(page, locale);
    await expect(dialog.getByText(locale === "en" ? "Your headquarters centers your maps, measures distances and is where drivers start." : "يُستخدم المقر لتوسيط خرائطك وحساب المسافات، ومنه ينطلق السائقون.")).toBeVisible();
    if (width === 390) {
      const box = await dialog.boundingBox();
      expect(box?.width).toBe(390);
      expect(box?.height).toBe(900);
    }
    await dialog.getByRole("combobox", { name: copy[locale].search }).fill(copy[locale].query);
    await page.getByRole("option", { name: new RegExp(`^${copy[locale].option}`) }).click();
    await expect(dialog.getByTestId("hq-nearest")).toHaveText(copy[locale].near);
    await expect(dialog.getByRole("combobox", { name: copy[locale].city, exact: true })).toHaveValue(copy[locale].option);
    await dialog.getByRole("textbox", { name: copy[locale].street }).fill("Al-Irsal Street");
    await dialog.getByRole("textbox", { name: copy[locale].landmark }).fill("Opposite the municipality");
    await shot(page, `section1-hq-dialog-${locale}-${width}`);
    await dialog.getByRole("button", { name: copy[locale].save, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: copy[locale].saved })).toBeVisible();
    expect(patches).toHaveLength(1);
    expect(patches[0]).toEqual({ latitude: 31.9038, longitude: 35.2034, address: null, locality: copy[locale].option, street: "Al-Irsal Street", landmark: "Opposite the municipality", expectedRevision: 0 });
    const card = page.getByRole("region", { name: copy[locale].hq });
    await expect(card.getByText(copy[locale].option, { exact: false }).first()).toBeVisible();
    await expect(card.getByText("31.903800, 35.203400")).toBeVisible();
    await expect(card.getByTestId("hq-map")).toBeVisible();
    // OD-219: the city is in the company menu, not in the header row.
    await expect(page.locator("header").getByTestId("company-chip-city")).toHaveCount(0);
    await page.locator("header").getByTestId("company-chip").click();
    await expect(page.getByRole("menu").getByTestId("company-chip-city")).toHaveText(copy[locale].option);
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, `section1-hq-card-${locale}-${width}`);
  });
}

test("current location shows accuracy and the desktop low-accuracy hint without saving", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 31.7767, longitude: 35.2345, accuracy: 850 });
  const dialog = await openDialog(page, "en");
  await dialog.getByRole("button", { name: copy.en.locate }).click();
  await expect(dialog.getByText("± 850 m")).toBeVisible();
  await expect(dialog.getByText("Computer locations are often approximate.", { exact: false })).toBeVisible();
  await dialog.getByText(copy.en.manual).click();
  await expect(dialog.getByRole("textbox", { name: copy.en.latitude })).toHaveValue("31.776700");
  await expect(dialog.getByRole("textbox", { name: copy.en.longitude })).toHaveValue("35.234500");
  await expect(dialog.getByTestId("hq-nearest")).toHaveText("Near Jerusalem");
  expect(patches).toHaveLength(0);
});

test("closing with unsaved changes asks first; keep editing or discard without saving", async ({ page }) => {
  headquarters = saved();
  const dialog = await openDialog(page, "en", true);
  await expect(dialog.getByRole("textbox", { name: copy.en.landmark })).toHaveValue("Opposite the municipality");
  await dialog.getByRole("textbox", { name: copy.en.landmark }).fill("Next to the mosque");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("dialog", { name: copy.en.discard });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: copy.en.keep }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: copy.en.landmark })).toHaveValue("Next to the mosque");
  await dialog.getByRole("button", { name: copy.en.cancel, exact: true }).click();
  await page.getByRole("dialog", { name: copy.en.discard }).getByRole("button", { name: copy.en.discardButton }).click();
  await expect(dialog).toHaveCount(0);
  expect(patches).toHaveLength(0);
  // An unchanged dialog closes without asking.
  await page.getByRole("button", { name: copy.en.edit, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: copy.en.edit, exact: true })).toBeFocused();
});

test("manual coordinates use text inputs, our own AR validation, Arabic digits and 6-decimal rounding", async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
  const dialog = await openDialog(page, "ar");
  await dialog.getByText(copy.ar.manual).click();
  const latitude = dialog.getByRole("textbox", { name: copy.ar.latitude });
  const longitude = dialog.getByRole("textbox", { name: copy.ar.longitude });
  for (const field of [latitude, longitude]) {
    await expect(field).toHaveAttribute("type", "text");
    await expect(field).toHaveAttribute("inputmode", "decimal");
    await expect(field).toHaveAttribute("dir", "ltr");
  }
  await latitude.fill("abc");
  await longitude.fill("200");
  await dialog.getByRole("button", { name: copy.ar.save, exact: true }).click();
  await expect(latitude).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByText("استخدم رقمًا عشريًا مثل 31.903800.")).toBeVisible();
  await expect(dialog.getByText("يجب أن يكون خط الطول بين", { exact: false })).toBeVisible();
  await expect(latitude).toBeFocused();
  expect(patches).toHaveLength(0);
  await latitude.fill("٣١٫٩٠٣٨١٢٣٤");
  await longitude.fill("35.2034");
  await dialog.getByRole("button", { name: copy.ar.save, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(patches[0]).toMatchObject({ latitude: 31.903812, longitude: 35.2034, locality: null, street: null, landmark: null });
});

test("saving without any location explains how to choose one", async ({ page }) => {
  const dialog = await openDialog(page, "en");
  await dialog.getByRole("button", { name: copy.en.save, exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose a location first");
  expect(patches).toHaveLength(0);
});

test("panning the map under the fixed pin moves the saved point", async ({ page }) => {
  headquarters = saved();
  const dialog = await openDialog(page, "en", true);
  await dialog.getByText(copy.en.manual).click();
  const longitude = dialog.getByRole("textbox", { name: copy.en.longitude });
  await expect(longitude).toHaveValue("35.203400");
  const canvas = dialog.getByTestId("hq-map").locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("HQ map canvas missing");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(longitude).not.toHaveValue("35.203400");
  const moved = Number(await longitude.inputValue());
  expect(moved).toBeGreaterThan(35.2034);
  await dialog.getByRole("button", { name: copy.en.save, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(patches[0]).toMatchObject({ longitude: moved, expectedRevision: 1, locality: "Ramallah" });
});

test("409: the latest headquarters is loaded into the dialog with a notice, and only that reviewed revision is saved", async ({ page }) => {
  headquarters = saved();
  patchStatus = 409;
  const dialog = await openDialog(page, "en", true);
  readGate = new Promise(resolve => { releaseRead = resolve; });
  await dialog.getByRole("textbox", { name: copy.en.street }).fill("Main Street");
  const save = dialog.getByRole("button", { name: copy.en.save, exact: true });
  await save.click();
  await expect.poll(() => patches.length).toBe(1);
  // While the latest record is loading, a blind second save is impossible.
  const submit = dialog.locator('button[type="submit"]');
  await expect(submit).toBeDisabled();
  await submit.click({ force: true });
  releaseRead();
  readGate = null;
  const notice = dialog.getByRole("alert");
  await expect(notice).toContainText("Headquarters changed in another session. The latest location is loaded; review it, then save.");
  await expect(dialog.getByRole("textbox", { name: copy.en.landmark })).toHaveValue("Changed in another session");
  await expect(dialog.getByRole("textbox", { name: copy.en.street })).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: copy.en.city, exact: true })).toHaveValue("Al-Bireh");
  await dialog.getByText(copy.en.manual).click();
  await expect(dialog.getByRole("textbox", { name: copy.en.latitude })).toHaveValue("31.910000");
  expect(patches).toHaveLength(1);
  // After reviewing the loaded record the user saves on top of its revision.
  await dialog.getByRole("textbox", { name: copy.en.street }).fill("Main Street");
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(patches.map(patch => patch.expectedRevision)).toEqual([1, 2]);
  expect(patches[1]).toMatchObject({ latitude: 31.91, longitude: 35.216, locality: "Al-Bireh", street: "Main Street", landmark: "Changed in another session" });
});

test("409 with the latest record unavailable keeps the stale revision, so a blind retry is refused again", async ({ page }) => {
  headquarters = saved();
  const dialog = await openDialog(page, "en", true);
  patchStatus = 409;
  readStatus = 503;
  await dialog.getByRole("textbox", { name: copy.en.street }).fill("Main Street");
  const save = dialog.getByRole("button", { name: copy.en.save, exact: true });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("couldn't load the latest location");
  await expect(dialog.getByRole("textbox", { name: copy.en.street })).toHaveValue("Main Street");
  patchStatus = 409;
  await save.click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches.map(patch => patch.expectedRevision)).toEqual([1, 1]);
  await expect(dialog).toBeVisible();
});

for (const locale of ["en", "ar"] as const) for (const width of [1440, 390]) {
  test(`company-first header chip: amber initials, one-line name, city and status in the menu, no stray scroll box in ${locale} at ${width}px`, async ({ page, context }) => {
    companyName = longName;
    headquarters = saved();
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/app");
    const chip = page.locator("header").getByTestId("company-chip");
    await expect(chip).toHaveAttribute("title", longName);
    // OD-219: neither the city nor an Active badge sits in the header row.
    await expect(chip.getByTestId("company-chip-city")).toHaveCount(0);
    await expect(chip.getByText(locale === "en" ? "Active" : "نشطة", { exact: true })).toHaveCount(0);
    const name = chip.getByTestId("company-chip-name");
    await expect(name).toHaveText(longName);
    // The 64px header holds the chip vertically centred, with nothing clipped at either edge.
    await expect(page.locator("header")).toHaveCSS("height", "64px");
    const geometry = await page.locator("header").evaluate(header => {
      const frame = header.getBoundingClientRect();
      const chipBox = header.querySelector('[data-testid="company-chip"]')!.getBoundingClientRect();
      const parts = Array.from(header.querySelectorAll('[data-testid="company-chip"] > *')).filter(element => element.checkVisibility() && !element.classList.contains("sr-only")).map(element => element.getBoundingClientRect());
      return { top: chipBox.top - frame.top, bottom: frame.bottom - chipBox.bottom, inside: parts.every(part => part.top >= frame.top && part.bottom <= frame.bottom) };
    });
    expect(geometry.inside).toBe(true);
    expect(geometry.top).toBeGreaterThanOrEqual(1);
    expect(Math.abs(geometry.top - geometry.bottom)).toBeLessThanOrEqual(2);
    if (width === 1440) {
      // Desktop: the name is one truncating line (OD-219); the tooltip and the menu carry the full name.
      await expect(name).toBeVisible();
      await expect(name).toHaveCSS("text-overflow", "ellipsis");
      expect((await name.boundingBox())!.height).toBeLessThanOrEqual(24);
    } else {
      // 390px: only the company mark shows; the name text is hidden but the button still names the company.
      await expect(name).toBeHidden();
    }
    // No scrollable box (the old arrows) anywhere in the header company context.
    expect(await page.locator("header").evaluate(header => Array.from(header.querySelectorAll("*")).filter(element => element.checkVisibility() && ["auto", "scroll"].includes(getComputedStyle(element).overflowY)).map(element => `${element.tagName}.${element.className}`))).toEqual([]);
    const avatar = chip.locator("span[aria-hidden=true]").first();
    await expect(avatar).toHaveText("فم");
    expect(await avatar.evaluate(element => getComputedStyle(element).backgroundColor)).toBe("rgb(245, 165, 36)");
    await chip.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByText(longName, { exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: copy[locale].settings })).toBeVisible();
    await shot(page, `section1-chip-${locale}-${width}`);
    await menu.getByRole("menuitem", { name: copy[locale].hq, exact: true }).click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await expect(page.getByRole("dialog", { name: copy[locale].dialog })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("the chip's Headquarters item opens the editor when already on Company settings", async ({ page }) => {
  await page.goto("/app/settings");
  await expect(page.getByRole("button", { name: copy.en.set, exact: true })).toBeVisible();
  await page.locator("header").getByTestId("company-chip").click();
  await page.getByRole("menuitem", { name: copy.en.hq, exact: true }).click();
  await expect(page.getByRole("dialog", { name: copy.en.dialog })).toBeVisible();
});

for (const staff of ["ACCOUNTANT", "OPERATIONS", "WAREHOUSE"] as const) {
  test(`OD-38 ${staff} reads the HQ city read-only, without a menu or any HQ write`, async ({ page }) => {
    role = staff;
    headquarters = saved();
    await page.goto("/app");
    const chip = page.locator("header").getByTestId("company-chip");
    await expect(chip).toContainText("Fixture Logistics");
    await expect(page.locator("header").getByRole("button", { name: copy.en.menu })).toHaveCount(0);
    await expect.poll(() => headquartersReads).toBeGreaterThanOrEqual(1);
    expect(patches).toEqual([]);
  });
}

test("UI-00 forms never show native bubbles: our own message, aria-invalid and focus on the first invalid field", async ({ page, context }) => {
  await context.clearCookies();
  for (const path of ["/login", "/signup", "/forgot-password"]) {
    await page.goto(path);
    await expect(page.locator("form").first()).toBeVisible();
    expect(await page.locator("form").evaluateAll(forms => forms.every(form => (form as HTMLFormElement).noValidate))).toBe(true);
  }
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const email = page.getByLabel("Work email");
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  const describedBy = await email.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy!.split(" ").pop()}"]`)).toHaveText("This field is required.");
  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Enter a valid email address, like name@company.com.")).toBeVisible();
  await email.fill("admin@example.invalid");
  await expect(page.getByText("Enter a valid email address, like name@company.com.")).toHaveCount(0);
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
});

for (const [route, editor] of [["/app/settings", null], ["/app/team", null], ["/app/drivers", "Add driver"], ["/app/vehicles", "Register vehicle"], ["/app/warehouses", "Add warehouse"], ["/app/merchants", "Create merchant"]] as const) {
  test(`UI-00 every form is noValidate on ${route}`, async ({ page }) => {
    formAudit = true;
    headquarters = saved();
    await page.goto(route);
    // Inspect a real form, including the initially closed resource editors.
    // A failed list read must not turn this audit into an empty assertion.
    if (editor === "Create merchant") await page.getByRole("link", { name: editor, exact: true }).first().click();
    else if (editor) await page.getByRole("button", { name: editor, exact: true }).first().click();
    const forms = editor && editor !== "Create merchant" ? page.getByRole("dialog").locator("form") : page.getByRole("main").locator("form");
    await forms.first().waitFor({ state: "visible" });
    expect(await page.locator("form").evaluateAll(forms => forms.every(form => (form as HTMLFormElement).noValidate)), route).toBe(true);
  });
}
