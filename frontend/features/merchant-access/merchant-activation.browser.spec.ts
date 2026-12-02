import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const token = "a".repeat(64);
let backend: Server;
let previewStatus: number;
let previews: unknown[];
let writes: string[];

test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("Content-Type", "application/json");
    if (pathname === "/merchant/invitations/preview") {
      previews.push(raw ? JSON.parse(raw) : null);
      res.statusCode = previewStatus;
      res.end(
        JSON.stringify(
          previewStatus === 200
            ? {
                success: true,
                data: {
                  email: "owner@merchant.test",
                  role: "OWNER",
                  companyName: "Hidden Delivery Co",
                  merchantName: "Hidden Merchant",
                  activationStatus: "PENDING",
                  requiresAgreement: true,
                  agreement: { deliveryFeeMinor: "1500" },
                },
              }
            : { success: false, message: "Invalid or expired invitation" },
        ),
      );
      return;
    }
    if (req.method !== "GET") writes.push(pathname);
    res.end(JSON.stringify({ success: false, message: "Unexpected fixture call" }));
  });
  await new Promise<void>((resolve) => backend.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(() => {
  previewStatus = 200;
  previews = [];
  writes = [];
});

const copy = {
  en: {
    title: "Activate Fleetora Merchant",
    steps: "Activation steps",
    step1: "Open your invitation link",
    step2: "Open the Fleetora Merchant app",
    step3: "Review and accept in the app",
    done: "Completed",
    current: "Current step",
    next: "What happens next",
    open: "Open Fleetora app",
    copyCode: "Copy activation code",
    copied: "Code copied.",
    show: "Show code",
    code: "Activation code",
    unusable: "This invitation link can't be used",
    limited: "Too many attempts",
    unavailable: "We couldn't check your invitation",
    retry: "Try again",
  },
  ar: {
    title: "تفعيل تطبيق Fleetora Merchant",
    steps: "خطوات التفعيل",
    step1: "افتح رابط الدعوة",
    step2: "افتح تطبيق Fleetora Merchant",
    step3: "راجع واقبل داخل التطبيق",
    done: "مكتملة",
    current: "الخطوة الحالية",
    next: "ماذا يحدث بعد ذلك",
    open: "فتح تطبيق Fleetora",
    copyCode: "نسخ رمز التفعيل",
    copied: "تم نسخ الرمز.",
    show: "إظهار الرمز",
    code: "رمز التفعيل",
    unusable: "لا يمكن استخدام رابط الدعوة هذا",
    limited: "محاولات كثيرة",
    unavailable: "تعذّر التحقق من الدعوة",
    retry: "إعادة المحاولة",
  },
} as const;

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
// Evidence screenshots go to .task-work/ when the runner names it (UI-00).
const shot = (name: string) =>
  path.join(process.env.MERCHANT_ACTIVATION_SCREENSHOTS ?? test.info().outputDir, name);

for (const locale of ["en", "ar"] as const) {
  const t = copy[locale];
  for (const width of [1280, 390]) {
    test(`a usable invitation shows numbered steps and opens the app only on tap in ${locale} at ${width}px`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize({ width, height: 900 });
      const httpRequests: { url: string; method: string }[] = [];
      page.on("request", (request) => {
        if (request.url().startsWith("http")) httpRequests.push({ url: request.url(), method: request.method() });
      });
      const response = await page.goto(`/merchant/activate#token=${token}`);
      expect(await response?.text()).not.toContain(token);
      await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
      await expect(page.getByRole("heading", { name: t.title, exact: true })).toBeVisible();

      const steps = page.getByRole("list", { name: t.steps, exact: true });
      await expect(steps).toBeVisible();
      const items = steps.getByRole("listitem");
      await expect(items).toHaveCount(3);
      await expect(items.nth(0)).toContainText(t.step1);
      await expect(items.nth(0)).toContainText(t.done);
      await expect(items.nth(1)).toContainText(t.step2);
      await expect(items.nth(1)).toHaveAttribute("aria-current", "step");
      await expect(items.nth(2)).toContainText(t.step3);
      await expect(steps.locator('[aria-current="step"]')).toHaveCount(1);
      await expect(page.getByRole("heading", { name: t.next, exact: true })).toBeVisible();

      const openApp = page.getByRole("link", { name: t.open, exact: true });
      await expect(openApp).toHaveAttribute("href", `fleetora-merchant://app/activate?token=${token}`);
      await expect(openApp).toHaveAccessibleDescription(
        locale === "en" ? /Install Fleetora Merchant on your phone/ : /ثبّت تطبيق Fleetora Merchant على هاتفك/,
      );
      await expect(page.locator("iframe")).toHaveCount(0);
      await expect(page.getByLabel(t.code, { exact: true })).toBeHidden();

      // No invitee, company, merchant or agreement data reaches the page.
      const text = await page.locator("body").innerText();
      for (const secret of [token, "owner@merchant.test", "Hidden Delivery Co", "Hidden Merchant", "1500"])
        expect(text).not.toContain(secret);

      await page.getByRole("button", { name: t.copyCode, exact: true }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
      await expect(page.getByRole("status").filter({ hasText: t.copied })).toBeVisible();
      const reveal = page.getByRole("button", { name: t.show, exact: true });
      await expect(reveal).toHaveAttribute("aria-expanded", "false");
      await reveal.click();
      await expect(page.getByLabel(t.code, { exact: true })).toHaveValue(token);

      // One same-origin preview read, token only in its body, never in any URL.
      expect(httpRequests.every((request) => !request.url.includes(token))).toBe(true);
      expect(httpRequests.filter((request) => request.url.includes("/api/"))).toEqual([
        { url: "http://localhost:3100/api/merchant/activate/preview", method: "POST" },
      ]);
      expect(previews).toEqual([{ token }]);
      expect(writes).toEqual([]);
      await noOverflow(page);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      await page.screenshot({ path: shot(`activation-valid-${locale}-${width}.png`), fullPage: true });
    });
  }

  test(`expired, used or revoked links show one generic answer and a next step in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    previewStatus = 400;
    await page.goto(`/merchant/activate#token=${token}`);
    const alert = page.getByRole("region", { name: t.title, exact: true }).getByRole("alert");
    await expect(alert).toContainText(t.unusable);
    await expect(alert).toContainText(locale === "en" ? "Ask your company for a new invitation link." : "اطلب رابط دعوة جديداً من شركتك.");
    // The answer never says which of invalid, expired, used or revoked applies.
    const text = (await page.locator("body").innerText()).toLowerCase();
    for (const word of ["expired", "revoked", "already used", "منتهي", "ملغا"]) expect(text).not.toContain(word);
    await expect(page.getByRole("list", { name: t.steps, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: t.copyCode, exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: t.open, exact: true })).toHaveAttribute("href", "fleetora-merchant://app/activate");
    expect(previews).toEqual([{ token }]);
    await noOverflow(page);
    await page.screenshot({ path: shot(`activation-unusable-${locale}-390.png`), fullPage: true });
  });

  test(`a failed check offers a retry instead of claiming the link is bad in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    previewStatus = 500;
    await page.goto(`/merchant/activate#token=${token}`);
    await expect(page.getByRole("region", { name: t.title, exact: true }).getByRole("alert")).toContainText(t.unavailable);
    await expect(page.getByText(t.unusable)).toHaveCount(0);
    previewStatus = 200;
    await page.getByRole("button", { name: t.retry, exact: true }).click();
    await expect(page.getByRole("list", { name: t.steps, exact: true })).toBeVisible();
    expect(previews).toHaveLength(2);
  });
}

test("too many attempts are reported without suggesting the link is invalid", async ({ page }) => {
  previewStatus = 429;
  await page.goto(`/merchant/activate#token=${token}`);
  await expect(page.getByRole("region", { name: copy.en.title, exact: true }).getByRole("alert")).toContainText(copy.en.limited);
  await expect(page.getByText(copy.en.unusable)).toHaveCount(0);
  await expect(page.getByRole("link", { name: copy.en.open, exact: true })).toHaveCount(0);
});

test("malformed and duplicate fragment tokens are rejected without any preview read", async ({ page }) => {
  for (const fragment of ["token=short", `token=${token}&token=${token}`, `token=${token}&companyId=foreign`]) {
    await page.goto(`/merchant/activate#${fragment}`);
    const region = page.getByRole("region", { name: copy.en.title, exact: true });
    await expect(region.getByRole("alert")).toContainText("Ask your company for a new invitation link.");
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.getByRole("link", { name: copy.en.open, exact: true })).toHaveAttribute("href", "fleetora-merchant://app/activate");
    await expect(region.locator('a[href="/login"]')).toHaveCount(0);
  }
  expect(previews).toEqual([]);
  expect(writes).toEqual([]);
});

test("the steps and actions are reachable by keyboard in order", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/merchant/activate#token=${token}`);
  const openApp = page.getByRole("link", { name: copy.en.open, exact: true });
  await expect(openApp).toBeVisible();
  await openApp.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: copy.en.copyCode, exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: copy.en.show, exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel(copy.en.code, { exact: true })).toHaveValue(token);
});
