import { createServer, type Server } from "node:http";
import { crc32, deflateSync } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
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

/** A solid-colour PNG built by hand, so the specs need no image library. */
function png(width: number, height: number, color = [245, 165, 36]): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => color).flat())]);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
/** A real 1 by 1 WebP, served when the fixture has to show "the stored logo". */
const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
const isWebp = (bytes: Buffer) => bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";

const companyId = "20000000-0000-4000-8000-0000000000aa";
let server: Server;
let phase: "ACTIVE" | "READ_ONLY" = "ACTIVE";
let logoVersion: number | null = null;
let logoBytes: Buffer = tinyWebp;
let logoMissing = false;
let puts: { contentType: string | undefined; parts: { name: string; filename: string | null; type: string; size: number }[] }[] = [];
let deletes = 0;
let putReply: { status: number; body: unknown } | null = null;
let deleteStatus = 200;
const company = { id: companyId, name: "Fixture Logistics", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, email: null, website: null, taxNumber: null, currency: "ILS", platformPlan: { nameAr: "النمو", nameEn: "Growth", version: 2 }, revision: 1, createdAt: "2026-11-27T00:00:00Z", updatedAt: "2026-11-27T00:00:00Z" };
const usage = { companyId, month: { month: "2026-12", from: "2026-11-30T22:00:00Z", to: "2026-12-31T22:00:00Z" }, items: [{ key: "drivers", limitKey: "maxDrivers", used: 1, limit: 5, level: "OK" }, { key: "staffUsers", limitKey: "maxStaffUsers", used: 1, limit: 3, level: "OK" }, { key: "merchants", limitKey: "maxMerchants", used: 0, limit: null, level: "UNLIMITED" }, { key: "parcelsThisMonth", limitKey: "maxParcelsPerMonth", used: 1, limit: 12, level: "OK" }] };
const headquarters = { latitude: 31.9038, longitude: 35.2034, address: null, locality: "Ramallah", street: "Al-Irsal Street", landmark: null, revision: 1, updatedAt: "2026-11-28T10:00:00.000Z" };

test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const respond = (data: unknown) => { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ success: true, data })); };
    if (url.pathname === "/auth/session")
      return respond({ id: "logo-user", name: "Fixture admin", email: "admin@example.invalid", role: "COMPANY_ADMIN", orgId: companyId,
        company: { id: companyId, name: company.name, currency: "ILS", approvalStatus: "ACTIVE", logoVersion, subscription: { phase, endsOn: phase === "ACTIVE" ? "2099-12-31" : "2026-10-01", graceEndsOn: null, readOnlySince: phase === "READ_ONLY" ? "2026-10-09" : null } } });
    if (url.pathname === "/company/profile" && request.method === "GET") return respond({ company });
    if (url.pathname === "/company/usage") return respond(usage);
    if (url.pathname === "/companies/me/headquarters" && request.method === "GET") return respond({ companyId, headquarters });
    if (url.pathname === "/company/logo" && request.method === "GET") {
      if (logoVersion === null || logoMissing) { response.writeHead(404).end("{}"); return; }
      response.writeHead(200, { "Content-Type": "image/webp", ETag: `"v${logoVersion}"` });
      response.end(logoBytes);
      return;
    }
    if (url.pathname === "/company/logo" && request.method === "PUT") {
      const form = await new Response(body, { headers: { "content-type": String(request.headers["content-type"]) } }).formData();
      puts.push({ contentType: request.headers["content-type"], parts: [...form.entries()].map(([name, value]) => typeof value === "string" ? { name, filename: null, type: "", size: value.length } : { name, filename: value.name, type: value.type, size: value.size }) });
      if (putReply) {
        response.writeHead(putReply.status, { "Content-Type": "application/json" }).end(JSON.stringify(putReply.body));
        putReply = null;
        return;
      }
      const file = form.get("logo");
      const bytes = file instanceof File ? Buffer.from(await file.arrayBuffer()) : tinyWebp;
      logoBytes = isWebp(bytes) ? bytes : tinyWebp;
      logoVersion = (logoVersion ?? 0) + 1;
      return respond({ version: logoVersion });
    }
    if (url.pathname === "/company/logo" && request.method === "DELETE") {
      deletes += 1;
      if (deleteStatus !== 200) { response.writeHead(deleteStatus, { "Content-Type": "application/json" }).end("{}"); return; }
      logoVersion = null;
      return respond({ version: null });
    }
    const locality = localityFixture(url);
    if (locality !== undefined) return respond(locality);
    response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(3101, "127.0.0.1", resolve); });
});
test.afterAll(async () => { if (server?.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
test.beforeEach(async ({ context, page }) => {
  phase = "ACTIVE"; logoVersion = null; logoBytes = tinyWebp; logoMissing = false; puts = []; deletes = 0; putReply = null; deleteStatus = 200;
  await context.addCookies([{ name: "fleetora_access", value: "logo-ui-fixture", url: "http://localhost:3100" }, { name: "fleetora_locale", value: "en", url: "http://localhost:3100" }]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://tiles.openfreemap.org/**", (route) => new URL(route.request().url()).pathname === "/styles/liberty"
    ? route.fulfill({ json: { version: 8, sources: { fixture: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "OpenFreeMap © OpenMapTiles © OpenStreetMap" } }, layers: [{ id: "background", type: "background", paint: { "background-color": "#dbe7ec" } }] } })
    : route.fulfill({ status: 204 }));
});

const branding = (page: Page) => page.locator("#branding");
const header = (page: Page) => page.getByTestId("settings-header");
/** OD-220: the company logo and name at the top of the sidebar. */
const chip = (page: Page) => page.getByRole("complementary", { name: "Workspace sidebar" }).locator("a[href='/app']").first();
const dialog = (page: Page, name = "Crop your logo") => page.getByRole("dialog", { name });
const choose = (page: Page, file: { name: string; mimeType: string; buffer: Buffer }) => page.locator('input[type="file"]').setInputFiles(file);
const picture = (where: Locator) => where.getByTestId("company-logo").locator("img");
async function open(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(width < 768 ? "/app/settings" : "/app/settings");
}

test("OD-214 without a logo the header, the Branding card and the chip show the initials and no image", async ({ page }) => {
  await open(page);
  await expect(header(page).getByTestId("company-logo")).toHaveText("FL");
  await expect(branding(page).getByTestId("company-logo")).toHaveText("FL");
  await expect(chip(page)).toContainText("FL");
  await expect(page.locator('[data-testid="company-logo"] img')).toHaveCount(0);
  await expect(branding(page).getByRole("button", { name: "Upload logo" })).toBeVisible();
  await expect(branding(page).getByRole("button", { name: "Remove logo" })).toHaveCount(0);
  await expect(branding(page)).toContainText("PNG, JPEG or WebP");
  await expect(branding(page)).toContainText("1 MB");
  await expect(branding(page)).toContainText("128");
});

test("OD-214 a chosen picture is cropped to a square, uploaded once, and then shown in the header, the card and the chip", async ({ page }) => {
  await open(page);
  await choose(page, { name: "../../acme logo.PNG", mimeType: "image/png", buffer: png(600, 400) });
  const crop = dialog(page);
  await expect(crop).toBeVisible();
  await expect(crop.getByRole("group", { name: "Logo crop area" })).toBeVisible();
  await expect(crop.getByTestId("logo-preview")).toHaveCount(2);
  await crop.getByRole("slider", { name: "Zoom" }).fill("2");
  await shot(page, "settings-logo-crop-en-1440");
  await crop.getByRole("button", { name: "Use this logo" }).click();
  await expect(page.getByText("Logo updated.")).toBeVisible();
  await expect(crop).toBeHidden();
  expect(puts).toHaveLength(1);
  expect(puts[0].contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(puts[0].parts).toEqual([expect.objectContaining({ name: "logo", filename: "logo" })]);
  expect(["image/webp", "image/png"]).toContain(puts[0].parts[0].type);
  expect(puts[0].parts[0].size).toBeLessThan(1_048_576);
  for (const where of [header(page), branding(page), chip(page)]) await expect(picture(where)).toBeVisible();
  await expect(branding(page).getByRole("button", { name: "Replace logo" })).toBeVisible();
  await expect(branding(page).getByRole("button", { name: "Remove logo" })).toBeVisible();
  // What was sent is a 512 by 512 square, whatever the original's shape.
  const size = await page.evaluate(async () => { const image = await createImageBitmap(await (await fetch("/api/company/logo")).blob()); return [image.width, image.height]; });
  expect(size).toEqual([512, 512]);
  await shot(page, "settings-logo-set-en-1440");
  await page.reload();
  await expect(picture(header(page))).toBeVisible();
  await expect(picture(chip(page))).toBeVisible();
});

test("the crop can be moved and zoomed with the keyboard and the buttons, and says where it is", async ({ page }) => {
  await open(page);
  await choose(page, { name: "wide.png", mimeType: "image/png", buffer: png(800, 400) });
  const crop = dialog(page);
  const area = crop.getByRole("group", { name: "Logo crop area" });
  const slider = crop.getByRole("slider", { name: "Zoom" });
  const status = crop.getByRole("status");
  await expect(slider).toHaveValue("1");
  await crop.getByRole("button", { name: "Zoom in" }).click();
  await crop.getByRole("button", { name: "Zoom in" }).click();
  await expect(slider).toHaveValue("1.5");
  await crop.getByRole("button", { name: "Zoom out" }).click();
  await expect(slider).toHaveValue("1.25");
  await area.focus();
  const before = await status.textContent();
  await area.press("ArrowLeft");
  await area.press("ArrowLeft");
  await area.press("Shift+ArrowLeft");
  await expect(status).not.toHaveText(before ?? "");
  await expect(status).toContainText(/across/);
  await area.press("+");
  await expect(slider).toHaveValue("1.5");
  await area.press("-");
  await expect(slider).toHaveValue("1.25");
  await crop.getByRole("button", { name: "Cancel" }).click();
  await expect(crop).toBeHidden();
  expect(puts).toEqual([]);
});

test("OD-215 a file the server would refuse is explained before anything is sent", async ({ page }) => {
  await open(page);
  const cases: [string, { name: string; mimeType: string; buffer: Buffer }, RegExp][] = [
    ["text", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }, /Choose a PNG, JPEG or WebP image/],
    ["svg", { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }, /SVG logos aren't accepted/],
    ["too big", { name: "huge.png", mimeType: "image/png", buffer: Buffer.concat([png(300, 300), Buffer.alloc(1_100_000)]) }, /larger than 1 MB/],
    ["too small", { name: "tiny.png", mimeType: "image/png", buffer: png(100, 100) }, /between 128 and 2048 pixels/],
    ["too large a picture", { name: "wide.png", mimeType: "image/png", buffer: png(2100, 140) }, /between 128 and 2048 pixels/],
    ["damaged", { name: "broken.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("this is not a picture")]) }, /couldn't read that image/],
  ];
  for (const [label, file, message] of cases) {
    await choose(page, file);
    await expect(branding(page).getByRole("alert"), label).toContainText(message);
    await expect(dialog(page), label).toBeHidden();
  }
  expect(puts).toEqual([]);
  await shot(page, "settings-logo-error-en-1440");
});

test("OD-215 the server's refusals are explained in the page language and the dialog stays open to try again", async ({ page }) => {
  await open(page);
  const cases: [{ status: number; body: unknown }, RegExp][] = [
    [{ status: 415, body: { success: false, code: "LOGO_SVG", message: "x" } }, /SVG logos aren't accepted/],
    [{ status: 400, body: { success: false, code: "LOGO_INVALID" } }, /couldn't be accepted/],
    [{ status: 429, body: { success: false, retryAfterSeconds: 120 } }, /Too many logo changes/],
    [{ status: 403, body: { success: false } }, /Only company administrators/],
    [{ status: 500, body: { success: false } }, /Couldn't save the logo/],
  ];
  await choose(page, { name: "a.png", mimeType: "image/png", buffer: png(400, 400) });
  const crop = dialog(page);
  for (const [reply, message] of cases) {
    putReply = reply;
    await crop.getByRole("button", { name: "Use this logo" }).click();
    await expect(crop.getByRole("alert")).toContainText(message);
    await expect(crop).toBeVisible();
  }
  await crop.getByRole("button", { name: "Use this logo" }).click();
  await expect(page.getByText("Logo updated.")).toBeVisible();
  expect(puts).toHaveLength(cases.length + 1);
});

test("removing the logo asks first, names the consequence, and returns to the initials", async ({ page }) => {
  logoVersion = 1;
  await open(page);
  await expect(picture(header(page))).toBeVisible();
  await branding(page).getByRole("button", { name: "Remove logo" }).click();
  const confirm = page.getByRole("dialog", { name: "Remove the logo?" });
  await expect(confirm).toContainText("initials");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  expect(deletes).toBe(0);
  await expect(picture(header(page))).toBeVisible();
  await branding(page).getByRole("button", { name: "Remove logo" }).click();
  await confirm.getByRole("button", { name: "Remove logo" }).click();
  await expect(page.getByText("Logo removed.")).toBeVisible();
  expect(deletes).toBe(1);
  await expect(page.locator('[data-testid="company-logo"] img')).toHaveCount(0);
  await expect(header(page).getByTestId("company-logo")).toHaveText("FL");
  await expect(branding(page).getByRole("button", { name: "Upload logo" })).toBeVisible();
});

test("a failed removal keeps the logo and says so", async ({ page }) => {
  logoVersion = 1;
  deleteStatus = 500;
  await open(page);
  await branding(page).getByRole("button", { name: "Remove logo" }).click();
  await page.getByRole("dialog", { name: "Remove the logo?" }).getByRole("button", { name: "Remove logo" }).click();
  await expect(branding(page).getByRole("alert")).toContainText("Couldn't remove the logo");
  await expect(picture(header(page))).toBeVisible();
});

test("a logo that cannot be loaded falls back to the initials, never a broken image", async ({ page }) => {
  logoVersion = 3;
  logoMissing = true;
  await open(page);
  await expect(header(page).getByTestId("company-logo")).toContainText("FL");
  await expect(chip(page)).toContainText("FL");
  const broken = await page.evaluate(() => [...document.querySelectorAll('[data-testid="company-logo"] img, aside a[href="/app"] img')].filter((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth === 0 && getComputedStyle(image).display !== "none" && getComputedStyle(image).visibility !== "hidden").length);
  expect(broken).toBe(0);
});

test("OD-97 a READ_ONLY company keeps its logo but cannot upload or remove one", async ({ page }) => {
  phase = "READ_ONLY";
  logoVersion = 1;
  await open(page);
  await expect(picture(header(page))).toBeVisible();
  await expect(branding(page).getByRole("button", { name: "Replace logo" })).toBeDisabled();
  await expect(branding(page).getByRole("button", { name: "Remove logo" })).toBeDisabled();
  await expect(branding(page)).toContainText("read-only");
  await expect(page.locator('input[type="file"]')).toBeDisabled();
});

test("at 390px the Branding tab, the crop dialog and the previews fit the screen", async ({ page }) => {
  await open(page, 390);
  await expect(page.getByRole("tab", { name: "Branding" })).toHaveAttribute("aria-selected", "true");
  await choose(page, { name: "a.png", mimeType: "image/png", buffer: png(500, 500) });
  const crop = dialog(page);
  await expect(crop).toBeVisible();
  const box = (await crop.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const area = (await crop.getByRole("group", { name: "Logo crop area" }).boundingBox())!;
  expect(area.width).toBeGreaterThanOrEqual(200);
  expect(Math.abs(area.width - area.height)).toBeLessThan(2);
  await expect(crop.getByRole("button", { name: "Use this logo" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "settings-logo-crop-en-390");
});

test("the logo controls speak Arabic and the layout turns right to left", async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
  logoVersion = 1;
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(branding(page).getByRole("button", { name: "استبدال الشعار" })).toBeVisible();
  await expect(branding(page).getByRole("button", { name: "إزالة الشعار" })).toBeVisible();
  await choose(page, { name: "a.png", mimeType: "image/png", buffer: png(400, 400) });
  const crop = dialog(page, "اقتصاص الشعار");
  await expect(crop.getByRole("slider", { name: "التكبير" })).toBeVisible();
  await expect(crop.getByRole("button", { name: "استخدام هذا الشعار" })).toBeVisible();
  await shot(page, "settings-logo-crop-ar-1440");
  await crop.getByRole("button", { name: "إلغاء" }).click();
  await choose(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(branding(page).getByRole("alert")).toContainText("اختر صورة بصيغة PNG أو JPEG أو WebP");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
