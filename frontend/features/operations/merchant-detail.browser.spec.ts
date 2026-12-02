import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const companyId = "10000000-0000-4000-8000-000000000001";
const merchantId = "10000000-0000-4000-8000-000000000003";
const invitationId = "10000000-0000-4000-8000-000000000004";
const newInvitationId = "10000000-0000-4000-8000-000000000005";
const token = "b".repeat(64);
const timestamp = "2026-12-01T12:00:00Z";
let backend: Server;
let role: string;
let activationStatus: "PENDING" | "ACTIVE";
let journeyBody: unknown;
let balances: unknown[];
let statement: unknown[];
let requests: { method: string; path: string }[];
let lookups: Record<string, string>[];

const capabilities = (who: string) => {
  const all = ["view", "manageMerchants", "manageParcels", "manageReturns", "viewFinance", "collect", "remit", "createSettlements", "approveSettlements", "paySettlements"];
  const allowed: Record<string, string[]> = {
    COMPANY_ADMIN: all,
    ACCOUNTANT: ["view", "viewFinance", "collect", "remit", "createSettlements", "approveSettlements", "paySettlements"],
    OPERATIONS: ["view", "manageParcels", "manageReturns"],
  };
  return Object.fromEntries(all.map((key) => [key, (allowed[who] ?? []).includes(key)]));
};
const pendingJourney = {
  steps: [
    { step: "ADDED", state: "done" },
    { step: "INVITATION", state: "done" },
    { step: "ACTIVE", state: "current" },
    { step: "FIRST_PARCEL", state: "upcoming" },
  ],
  invitation: { state: "PENDING", invitationId },
  nextAction: "RESEND",
};
const invitation = (id: string, state = "PENDING") => ({
  id, companyId, merchantId, email: "owner@example.com", role: "OWNER", permissions: [],
  state, expiresAt: timestamp, createdAt: timestamp, acceptedAt: null, revokedAt: null,
});

test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
    for await (const chunk of req) void chunk;
    requests.push({ method: req.method ?? "", path: pathname });
    res.setHeader("Content-Type", "application/json");
    let data: unknown;
    if (pathname === "/auth/session")
      data = { id: "10000000-0000-4000-8000-000000000002", name: "Fixture user", email: null, role, orgId: companyId, company: { id: companyId, name: "Fixture company", currency: "ILS" } };
    else if (pathname === "/parcels/config")
      data = { companyId, capabilities: capabilities(role), transitions: {}, currencies: ["ILS"] };
    else if (pathname === `/operations/merchants/${merchantId}/invitations/${invitationId}/resend`)
      data = { ...invitation(newInvitationId), token, activationUrl: `https://app.fleetora.test/merchant/activate#token=${token}`, delivery: "MANUAL" };
    else if (pathname === `/operations/merchants/${merchantId}/invitations`)
      data = { companyId, merchantId, items: [invitation(invitationId)] };
    else if (pathname === "/operation-lookups") {
      // Mirrors the server: `selected` resolves only a same-company ACTIVE merchant.
      const query = new URL(req.url ?? "/", "http://fixture.invalid").searchParams;
      lookups.push(Object.fromEntries(query));
      const row = { id: merchantId, label: "Fixture Merchant", detail: "+970599000000" };
      data = {
        companyId,
        items: query.get("kind") === "merchants" ? [row] : [],
        selected: query.get("kind") === "merchants" && query.get("activationStatus") === "ACTIVE" && query.get("selected") === merchantId ? row : null,
      };
    } else if (pathname === `/merchants/business/${merchantId}/statement`)
      data = { companyId, items: statement, page: 1, pageSize: 25, hasNext: false };
    else if (pathname === `/merchants/business/${merchantId}`)
      data = {
        companyId,
        merchant: {
          id: merchantId, companyId, name: "Fixture Merchant", contactName: "Fixture contact", phone: "+970599000000",
          pickupAddress: "Fixture pickup address", city: "Ramallah", active: true, activationStatus,
          legacyActivation: false, currency: "ILS", deliveryFee: "15.00", returnFee: "5.00", serviceFee: "0.00",
          feePayer: "MERCHANT", returnFeePolicy: "ON_MERCHANT_HANDOFF", revision: 1, createdAt: timestamp, updatedAt: timestamp,
        },
        statistics: { total: 0, delivered: 0, returns: 0 },
        balances: role === "OPERATIONS" ? [] : balances,
        ...(role === "COMPANY_ADMIN" ? { journey: journeyBody } : {}),
      };
    else data = { companyId, items: [], page: 1, pageSize: 25, hasNext: false };
    res.end(JSON.stringify({ success: true, data }));
  });
  await new Promise<void>((resolve) => backend.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  role = "COMPANY_ADMIN";
  activationStatus = "PENDING";
  journeyBody = pendingJourney;
  balances = [];
  statement = [];
  requests = [];
  lookups = [];
  await context.addCookies([{ name: "fleetora_access", value: "isolated-merchant-detail-fixture", url: "http://localhost:3100", httpOnly: true }]);
});

const copy = {
  en: {
    crumb: "Breadcrumb", merchants: "Merchants", pending: "Pending activation", journey: "Merchant journey",
    invitationSent: "Invitation sent", activeStep: "Accepted & Active", resend: "Resend invitation", edit: "Edit merchant",
    refresh: "Refresh", tabs: "Merchant sections", overview: "Overview", access: "Access & invitation", terms: "Terms",
    parcels: "Parcels", finance: "Finance", feeHint: "Shown in the merchant's agreement.", empty: "No financial activity yet.",
    emptyHint: "It appears after the first delivered parcel.", pendingFinance: "Financial actions are available once the owner accepts the invitation and agreement.",
    whatsapp: "Send via WhatsApp", revoke: "Revoke", current: "Current step", hint: "Waiting for the owner to accept.",
  },
  ar: {
    crumb: "مسار التنقل", merchants: "التجار", pending: "بانتظار التفعيل", journey: "مسار التاجر",
    invitationSent: "أُرسلت الدعوة", activeStep: "قُبلت وأصبح نشطًا", resend: "إعادة إرسال الدعوة", edit: "تعديل التاجر",
    refresh: "تحديث", tabs: "أقسام التاجر", overview: "نظرة عامة", access: "الوصول والدعوة", terms: "الشروط",
    parcels: "الطرود", finance: "المالية", feeHint: "تظهر في اتفاقية التاجر.", empty: "لا توجد حركة مالية بعد.",
    emptyHint: "تظهر بعد تسليم أول طرد.", pendingFinance: "تتوفر الإجراءات المالية بعد أن يقبل المالك الدعوة والاتفاقية.",
    whatsapp: "إرسال عبر واتساب", revoke: "إلغاء الدعوة", current: "الخطوة الحالية", hint: "بانتظار قبول المالك.",
  },
} as const;
const shot = (name: string) => path.join(process.env.MERCHANT_DETAIL_SCREENSHOTS ?? test.info().outputDir, name);
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
const header = (page: Page) => page.getByRole("heading", { level: 2, name: /^Fixture Merchant/ });

for (const locale of ["en", "ar"] as const) {
  const t = copy[locale];
  for (const width of [1280, 390]) {
    test(`OD-50 pending merchant: header, journey, tabs and resend in ${locale} at ${width}px`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/app/merchants/${merchantId}`);

      // Breadcrumb replaces Back; name and status appear once, in the header.
      const crumb = page.getByRole("navigation", { name: t.crumb, exact: true });
      await expect(crumb.getByRole("link", { name: t.merchants, exact: true })).toHaveAttribute("href", "/app/merchants");
      await expect(crumb.locator('[aria-current="page"]')).toHaveText("Fixture Merchant");
      await expect(page.getByRole("link", { name: /^(Back|رجوع)$/ })).toHaveCount(0);
      await expect(header(page)).toContainText(t.pending);
      await expect(page.getByText("Fixture Merchant", { exact: true })).toHaveCount(2); // breadcrumb + header

      // One primary action for the state, one Refresh for the page.
      await expect(page.getByRole("button", { name: t.resend, exact: true })).toHaveCount(1);
      await expect(page.getByRole("button", { name: t.refresh, exact: true })).toHaveCount(1);
      await expect(page.getByRole("link", { name: t.edit, exact: true })).toHaveCount(1);

      const steps = page.getByRole("list", { name: t.journey, exact: true }).getByRole("listitem");
      await expect(steps).toHaveCount(4);
      await expect(steps.nth(1)).toContainText(t.invitationSent);
      await expect(steps.nth(2)).toHaveAttribute("aria-current", "step");
      await expect(steps.nth(2)).toContainText(t.activeStep);
      await expect(steps.nth(2)).toContainText(t.current);
      await expect(page.getByText(t.hint)).toBeVisible();

      const tablist = page.getByRole("tablist", { name: t.tabs, exact: true });
      for (const name of [t.overview, t.access, t.terms, t.parcels, t.finance])
        await expect(tablist.getByRole("tab", { name, exact: true })).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: shot(`detail-pending-${locale}-${width}.png`), fullPage: true });

      await tablist.getByRole("tab", { name: t.terms, exact: true }).click();
      await expect(page).toHaveURL(/\?tab=terms$/);
      await expect(page.getByText("15 ₪", { exact: true })).toBeVisible();
      await expect(page.getByText(t.feeHint, { exact: false }).first()).toBeVisible();
      await expect(page.getByText(/ILS/)).toHaveCount(0);

      await tablist.getByRole("tab", { name: t.finance, exact: true }).click();
      await expect(page).toHaveURL(/\?tab=finance$/);
      await expect(page.getByText(t.pendingFinance, { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: t.empty, exact: true })).toBeVisible();
      await expect(page.getByText(t.emptyHint, { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /Record adjustment|تسجيل تسوية/ })).toHaveCount(0);
      await expect(page.getByText(/Change the search|غيّر البحث/)).toHaveCount(0);
      await noOverflow(page);
      await page.screenshot({ path: shot(`detail-finance-${locale}-${width}.png`), fullPage: true });

      await tablist.getByRole("tab", { name: t.access, exact: true }).click();
      const region = page.locator("#app-access");
      await expect(region.getByText("owner@example.com", { exact: true })).toBeVisible();
      await expect(region.locator("time")).toContainText("01/12/2026");
      await expect(region.getByRole("textbox")).toHaveCount(0); // no create form while one is open
      await expect(region.getByRole("button")).toHaveText([t.resend, t.revoke]);

      // Header Resend replaces the link and shows copy + WhatsApp once.
      await page.getByRole("button", { name: t.resend, exact: true }).first().click();
      const link = `https://app.fleetora.test/merchant/activate#token=${token}`;
      await expect(region.locator("input").first()).toHaveValue(link);
      const share = region.getByRole("link", { name: t.whatsapp, exact: true });
      await expect(share).toHaveAttribute("href", new RegExp(`^https://wa\\.me/970599000000\\?text=.*${encodeURIComponent(link).replaceAll(".", "\\.")}`));
      expect(requests.filter((r) => r.method === "POST").map((r) => r.path)).toEqual([
        `/operations/merchants/${merchantId}/invitations/${invitationId}/resend`,
      ]);
      await noOverflow(page);
      await page.screenshot({ path: shot(`detail-access-${locale}-${width}.png`), fullPage: true });
    });
  }
}

test("an active merchant shows balances and adjustments in the Finance tab with symbol amounts", async ({ page }) => {
  activationStatus = "ACTIVE";
  journeyBody = { ...pendingJourney, steps: pendingJourney.steps.map((s, i) => ({ ...s, state: i < 3 ? "done" : "current" })), invitation: { state: "ACCEPTED", invitationId }, nextAction: "CREATE_PARCEL" };
  balances = [{ currency: "ILS", balance: "83.00", eligible: "83.00", paid: "0.00" }];
  statement = [{ id: "10000000-0000-4000-8000-000000000009", kind: "DELIVERY_FEE", reason: "DELIVERY_FEE", amount: "-17.00", currency: "ILS", createdAt: timestamp }];
  await page.goto(`/app/merchants/${merchantId}?tab=finance`);
  await expect(page.getByRole("link", { name: "Create parcel", exact: true })).toHaveAttribute("href", `/app/parcels/new?merchant=${merchantId}`);
  await expect(page.getByText("83 ₪", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("-17 ₪", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record adjustment", exact: true })).toHaveCount(1);
  await expect(page.getByText(copy.en.pendingFinance)).toHaveCount(0);
  await expect(page.getByRole("tabpanel", { name: "Finance" }).getByRole("link", { name: "Merchant settlements", exact: true })).toHaveAttribute("href", `/app/settlements?merchantId=${merchantId}`);
});

test("OD-14 Operations sees Overview and Parcels only, no journey, and never reads invitations", async ({ page }) => {
  role = "OPERATIONS";
  await page.goto(`/app/merchants/${merchantId}?tab=finance`);
  await expect(header(page)).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Merchant sections" }).getByRole("tab");
  await expect(tabs).toHaveText(["Overview", "Parcels"]);
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("list", { name: "Merchant journey" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Edit merchant", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resend invitation" })).toHaveCount(0);
  expect(requests.some((r) => r.path.includes("/invitations"))).toBe(false);
});

test("Accountants see Terms and Finance but no access tab, journey or merchant edits", async ({ page }) => {
  role = "ACCOUNTANT";
  await page.goto(`/app/merchants/${merchantId}?tab=access`);
  const tabs = page.getByRole("tablist", { name: "Merchant sections" }).getByRole("tab");
  await expect(tabs).toHaveText(["Overview", "Terms", "Parcels", "Finance"]);
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("list", { name: "Merchant journey" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Edit merchant", exact: true })).toHaveCount(0);
  expect(requests.some((r) => r.path.includes("/invitations"))).toBe(false);
});

test("tabs are reachable and selectable by keyboard and Back restores the previous tab", async ({ page }) => {
  await page.goto(`/app/merchants/${merchantId}`);
  const terms = page.getByRole("tab", { name: "Terms", exact: true });
  await terms.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?tab=terms$/);
  await expect(terms).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("the new-parcel page preselects a valid ?merchant= and ignores an invalid one", async ({ page }) => {
  await page.goto(`/app/parcels/new?merchant=${merchantId}`);
  const merchantField = page.getByRole("combobox", { name: "Merchants", exact: true });
  await expect(merchantField).toHaveValue("Fixture Merchant");
  expect(lookups).toContainEqual(expect.objectContaining({ kind: "merchants", activationStatus: "ACTIVE", selected: merchantId }));
  for (const other of ["10000000-0000-4000-8000-0000000000ff", "not-a-uuid"]) {
    lookups = [];
    await page.goto(`/app/parcels/new?merchant=${other}`);
    await expect(page.getByRole("combobox", { name: "Merchants", exact: true })).toHaveValue("");
    // A malformed id never reaches the server; a well-formed foreign id is rejected there.
    expect(lookups.some((query) => query.selected === "not-a-uuid")).toBe(false);
  }
});
