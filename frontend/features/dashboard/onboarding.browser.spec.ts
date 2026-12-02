import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { overviewFixture } from "@/tests/fixtures/overview";

const companyId = "onboarding-company";
const sessionUser = (role: string) => ({
  id: "onboarding-admin", name: "Onboarding Admin", email: null, role, orgId: companyId,
  company: { id: companyId, name: "Onboarding Logistics", currency: "ILS" },
});
type Step = { step: string; done: boolean; progress?: { activated: number; invited: number } };
const steps = (done: boolean[], progress = { activated: 1, invited: 2 }): Step[] =>
  ["HEADQUARTERS", "PRICED_ZONE", "DRIVER_APP", "MERCHANT", "FIRST_PARCEL"].map((step, index) =>
    step === "MERCHANT" ? { step, done: done[index], progress } : { step, done: done[index] });
const status = (done: boolean[], dismissed = false) => {
  const completed = done.filter(Boolean).length;
  return { companyId, steps: steps(done), completed, total: 5, dismissed, visible: !dismissed && completed < 5 };
};
let backend: Server;
let role: string;
let current: ReturnType<typeof status>;
let onboardingStatus: number;
let calls: { method: string; path: string }[];

test.beforeAll(async () => {
  backend = createServer(async (request, response) => {
    for await (const chunk of request) void chunk;
    const pathname = request.url ?? "/";
    response.setHeader("Content-Type", "application/json");
    const respond = (data: unknown) => response.end(JSON.stringify({ success: true, data }));
    if (pathname === "/auth/session") return respond(sessionUser(role));
    if (pathname.startsWith("/dashboard/onboarding")) {
      calls.push({ method: request.method ?? "", path: pathname });
      if (onboardingStatus !== 200) return response.writeHead(onboardingStatus).end(JSON.stringify({ success: false }));
      if (pathname === "/dashboard/onboarding/dismiss") current = { ...current, dismissed: true, visible: false };
      return respond(current);
    }
    if (pathname === "/dashboard/overview") return respond(overviewFixture(companyId));
    if (pathname === "/fleet/locations")
      return respond({ companyId, serverTime: new Date().toISOString(), freshnessSeconds: 45, headquarters: null, drivers: [] });
    response.writeHead(503).end(JSON.stringify({ success: false }));
  });
  await new Promise<void>((resolve) => backend.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(async ({ context, page }) => {
  role = "COMPANY_ADMIN";
  current = status([true, false, false, true, false]);
  onboardingStatus = 200;
  calls = [];
  await context.addCookies([{ name: "fleetora_access", value: "onboarding-fixture", url: "http://localhost:3100", httpOnly: true }]);
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { user: sessionUser(role) } }));
  await page.route("https://tiles.openfreemap.org/**", (route) => route.abort());
});

const copy = {
  en: { title: "Get started", progress: "2 of 5", hide: "Hide checklist", merchant: "1 of 2 invited merchants active",
    actions: ["Open delivery pricing", "Invite a driver", "Create parcel"], done: "Set your company headquarters" },
  ar: { title: "ابدأ من هنا", progress: "2 من 5", hide: "إخفاء قائمة البدء", merchant: "1 من 2 تجار مدعوين أصبحوا نشطين",
    actions: ["فتح تسعير التوصيل", "دعوة سائق", "إنشاء طرد"], done: "حدّد مقر الشركة" },
} as const;
const shot = (name: string) => path.join(process.env.ONBOARDING_SCREENSHOTS ?? test.info().outputDir, name);
const checklist = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

for (const locale of ["en", "ar"] as const) {
  const t = copy[locale];
  for (const width of [1280, 390]) {
    test(`OD-47 checklist shows progress and one action per incomplete step in ${locale} at ${width}px`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.setViewportSize({ width, height: 1000 });
      await page.goto("/app");
      const region = checklist(page, t.title);
      await expect(region).toBeVisible();
      await expect(region.getByText(t.progress, { exact: true })).toBeVisible();
      const bar = region.getByRole("progressbar");
      await expect(bar).toHaveAttribute("aria-valuenow", "2");
      await expect(bar).toHaveAttribute("aria-valuemax", "5");
      const items = region.getByRole("listitem");
      await expect(items).toHaveCount(5);
      // Completed steps stay readable, with no action.
      await expect(items.nth(0)).toContainText(t.done);
      await expect(items.nth(0).getByRole("link")).toHaveCount(0);
      await expect(items.nth(3).getByRole("link")).toHaveCount(0);
      await expect(items.nth(3)).toContainText(t.merchant);
      // Exactly one action per incomplete step, to the exact page.
      await expect(region.getByRole("link")).toHaveText([...t.actions]);
      const hrefs = await region.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
      expect(hrefs).toEqual(["/app/pricing", "/app/drivers?group=APP_NOT_ACTIVATED", "/app/parcels/new"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await region.screenshot({ path: shot(`onboarding-${locale}-${width}.png`) });
    });
  }
}

test("the merchant action goes to the new-merchant page while no merchant is invited", async ({ page }) => {
  current = { ...status([false, false, false, false, false]), steps: steps([false, false, false, false, false], { activated: 0, invited: 0 }) };
  await page.goto("/app");
  const region = checklist(page, "Get started");
  await expect(region.getByRole("link", { name: "Add merchant", exact: true })).toHaveAttribute("href", "/app/merchants/new");
  await expect(region.getByRole("link", { name: "Set headquarters", exact: true })).toHaveAttribute("href", "/app/settings#headquarters");
  await expect(region.getByText(/invited merchants active/)).toHaveCount(0);
});

test("OD-49 hiding the checklist is saved on the server and stays hidden after reload", async ({ page }) => {
  await page.goto("/app");
  await checklist(page, "Get started").getByRole("button", { name: "Hide checklist", exact: true }).click();
  await expect(checklist(page, "Get started")).toHaveCount(0);
  expect(calls).toContainEqual({ method: "POST", path: "/dashboard/onboarding/dismiss" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Company snapshot" })).toBeVisible();
  await expect(checklist(page, "Get started")).toHaveCount(0);
});

test("OD-47 the checklist hides itself at 5 of 5", async ({ page }) => {
  current = status([true, true, true, true, true]);
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Company snapshot" })).toBeVisible();
  await expect(checklist(page, "Get started")).toHaveCount(0);
});

test("a failed read offers a retry and never claims progress", async ({ page }) => {
  onboardingStatus = 500;
  await page.goto("/app");
  await expect(page.getByText("Setup steps couldn't be loaded.")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  onboardingStatus = 200;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(checklist(page, "Get started")).toBeVisible();
});

for (const denied of ["ACCOUNTANT", "OPERATIONS", "WAREHOUSE"])
  test(`${denied} never sees or requests the checklist`, async ({ page }) => {
    role = denied;
    await page.goto("/app");
    await expect(page.getByRole("navigation", { name: "Workspace" }).first()).toBeVisible();
    await expect(checklist(page, "Get started")).toHaveCount(0);
    expect(calls).toEqual([]);
  });

test("the checklist actions are reachable by keyboard", async ({ page }) => {
  await page.goto("/app");
  const region = checklist(page, "Get started");
  const hide = region.getByRole("button", { name: "Hide checklist", exact: true });
  await hide.focus();
  await page.keyboard.press("Tab");
  await expect(region.getByRole("link", { name: "Open delivery pricing", exact: true })).toBeFocused();
});
