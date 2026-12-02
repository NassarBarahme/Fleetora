import path from "node:path";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { typeWithoutNavigation } from "@/tests/focus-retention";
import { localityFixture } from "@/tests/fixtures/localities";

// Isolated HTTP fixtures (mock-backed): these prove frontend behavior, not live backend integration.
const companyId = "10000000-0000-4000-8000-000000000001";
const merchantId = "10000000-0000-4000-8000-000000000010";
const pausedId = "10000000-0000-4000-8000-000000000011";
const invitationId = "10000000-0000-4000-8000-000000000012";
const token = "a".repeat(64);
const timestamp = "2026-11-20T10:00:00Z";
const groups = ["ACTIVE", "PENDING_ACTIVATION", "NO_INVITATION", "PAUSED"] as const;
type Group = (typeof groups)[number];
const merchants = [
  {
    id: merchantId, companyId, name: "Fixture Rafidia Boutique", contactName: "Rana Fixture", phone: "+970599100202",
    secondaryPhone: null, pickupAddress: "Rafidia Street, Nablus", city: "نابلس", pickupLocality: "نابلس",
    pickupArea: "Rafidia Street", pickupLandmark: null, latitude: 32.2211, longitude: 35.2544, notes: null,
    active: true, activationStatus: "PENDING", currency: "ILS", deliveryFee: "20.00", returnFee: "5.00",
    serviceFee: "0.00", feePayer: "MERCHANT", returnFeePolicy: "ON_MERCHANT_HANDOFF", paymentNotes: null,
    revision: 3, createdAt: timestamp, updatedAt: timestamp, listStatus: "NO_INVITATION" as Group,
  },
  {
    id: pausedId, companyId, name: "Fixture Paused Bakery", contactName: "Sami Fixture", phone: "+972541234567",
    secondaryPhone: null, pickupAddress: "Old City", city: "الخليل", pickupLocality: null, pickupArea: null,
    pickupLandmark: null, latitude: null, longitude: null, notes: null, active: false, activationStatus: "ACTIVE",
    currency: "ILS", deliveryFee: "15.50", returnFee: "5.00", serviceFee: "0.00", feePayer: "CUSTOMER",
    returnFeePolicy: "NONE", paymentNotes: null, revision: 1, createdAt: timestamp, updatedAt: timestamp,
    listStatus: "PAUSED" as Group,
  },
];
let backend: Server;
let role: string, empty: boolean, paged: boolean;
let writes: { method: string; path: string; body: Record<string, unknown> }[];
let listQueries: URLSearchParams[], countSearches: (string | null)[];

function visible(search: string | null, group: string | null) {
  if (empty) return [];
  return merchants.filter((m) =>
    (!group || m.listStatus === group) &&
    (!search || `${m.name} ${m.contactName}`.toLowerCase().includes(search.toLowerCase())));
}
function row(m: (typeof merchants)[number]) {
  const manage = role === "COMPANY_ADMIN";
  const base = { ...m, actions: { edit: manage, inviteOwner: manage && m.listStatus === "NO_INVITATION" } };
  if (role !== "OPERATIONS") return base;
  // OD-14: Operations never receives commercial terms.
  const { currency: _c, deliveryFee: _d, returnFee: _r, serviceFee: _s, feePayer: _f, returnFeePolicy: _p, paymentNotes: _n, ...profile } = base;
  void [_c, _d, _r, _s, _f, _p, _n];
  return profile;
}

test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const end = (data: unknown) => res.end(JSON.stringify({ success: true, data }));
    if (req.method !== "GET") writes.push({ method: req.method ?? "", path: url.pathname, body: raw ? JSON.parse(raw) : {} });
    if (url.pathname === "/auth/session")
      return end({ id: "10000000-0000-4000-8000-000000000002", name: "Fixture admin", email: null, role, orgId: companyId, company: { id: companyId, name: "Fixture company", currency: "ILS" } });
    const locality = localityFixture(url);
    if (locality !== undefined) return end(locality);
    if (url.pathname === "/parcels/config") {
      const admin = role === "COMPANY_ADMIN";
      return end({ companyId, capabilities: { view: true, manageMerchants: admin, manageParcels: admin || role === "OPERATIONS", viewFinance: admin || role === "ACCOUNTANT" }, transitions: {}, currencies: ["ILS"] });
    }
    if (url.pathname === "/merchants/business/counts") {
      const search = url.searchParams.get("search");
      countSearches.push(search);
      const items = visible(search, null);
      const counts = Object.fromEntries(groups.map((g) => [g, items.filter((m) => m.listStatus === g).length]));
      return end({ companyId, total: items.length, counts });
    }
    if (url.pathname === "/merchants/business" && req.method === "GET") {
      listQueries.push(url.searchParams);
      const requested = Number(url.searchParams.get("page") ?? 1);
      return end({ companyId, items: visible(url.searchParams.get("search"), url.searchParams.get("group")).map(row), page: requested, pageSize: 25, hasNext: paged && requested === 1 && !url.searchParams.get("search") });
    }
    if (url.pathname === "/merchants/business" && req.method === "POST")
      return end({ companyId, merchant: { ...merchants[0], ...JSON.parse(raw), id: merchantId, revision: 1 } });
    if (url.pathname === `/merchants/business/${merchantId}` && req.method === "PATCH")
      return end({ companyId, merchant: { ...merchants[0], ...JSON.parse(raw) } });
    if (url.pathname === `/merchants/business/${merchantId}`)
      return end({ companyId, merchant: row(merchants[0]), statistics: { total: 0, delivered: 0, returns: 0 }, balances: [] });
    if (url.pathname === `/operations/merchants/${merchantId}/invitations`) {
      const invitation = { companyId, merchantId, id: invitationId, email: "owner@example.com", role: "OWNER", permissions: [], state: "PENDING", expiresAt: timestamp, createdAt: timestamp, acceptedAt: null, revokedAt: null };
      return req.method === "POST"
        ? end({ ...invitation, token, activationUrl: `https://app.fleetora.test/merchant/activate#token=${token}`, delivery: "EMAIL" })
        : end({ companyId, merchantId, items: [] });
    }
    if (url.pathname === "/companies/me/headquarters") return end({ companyId, headquarters: null });
    return res.writeHead(404).end(JSON.stringify({ success: false }));
  });
  await new Promise<void>((resolve) => backend.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  role = "COMPANY_ADMIN";
  empty = false;
  paged = false;
  writes = [];
  listQueries = [];
  countSearches = [];
  await context.addCookies([{ name: "fleetora_access", value: "merchants-list-fixture", url: "http://localhost:3100", httpOnly: true }]);
});

const tabs = (page: Page) => page.getByRole("navigation", { name: "Merchant status" });
const merchantsTable = (page: Page) => page.getByRole("table", { name: "Merchants" });

test("UI-00 / OD-43 merchant tabs show server counts, live in the URL and support Back", async ({ page }) => {
  await page.goto("/app/merchants");
  for (const [name, count] of [["All", "2"], ["Active", "0"], ["Pending activation", "0"], ["No invitation", "1"], ["Paused", "1"]])
    await expect(tabs(page).getByRole("button", { name: `${name} ${count}`, exact: true })).toBeVisible();
  await expect(tabs(page).getByRole("button", { name: "All 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await tabs(page).getByRole("button", { name: "Paused 1", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/merchants\?group=PAUSED$/);
  await expect.poll(() => listQueries.map((query) => query.toString())).toContainEqual(expect.stringContaining("group=PAUSED"));
  await expect(merchantsTable(page).getByRole("link", { name: "Fixture Paused Bakery", exact: true })).toBeVisible();
  await expect(merchantsTable(page).getByText("Fixture Rafidia Boutique")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/merchants$/);
  await expect(tabs(page).getByRole("button", { name: "All 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Every tab count equals the rows that tab lists.
  await tabs(page).getByRole("button", { name: "No invitation 1", exact: true }).click();
  await expect(merchantsTable(page).getByRole("row")).toHaveCount(2);
});

test("UI-00 merchant rows: status badge, '20 ₪' fee, OD-40 phone, whole-row open and a ⋯ menu of server actions", async ({ page }) => {
  await page.goto("/app/merchants");
  const row = merchantsTable(page).getByRole("row", { name: /Fixture Rafidia Boutique/ });
  await expect(row.getByText("No invitation", { exact: true })).toBeVisible();
  await expect(row.getByText("20 ₪", { exact: true })).toBeVisible();
  const phone = row.getByText("059 910 0202", { exact: true });
  await expect(phone).toHaveAttribute("dir", "ltr");
  await expect(row.getByText(merchantId)).toHaveCount(0);
  const menu = row.getByRole("button", { name: "Actions for Fixture Rafidia Boutique", exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText(["Edit merchant", "Invite owner"]);
  await page.keyboard.press("Escape");
  // The paused row reports no invite action.
  await merchantsTable(page).getByRole("row", { name: /Fixture Paused Bakery/ }).getByRole("button", { name: "Actions for Fixture Paused Bakery", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Edit merchant"]);
  await page.keyboard.press("Escape");
  await row.getByText("Rafidia Street, Nablus").click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  expect(writes).toEqual([]);
});

test("UI-00 / UX-01 merchant search updates as you type, keeps the URL and counts follow it", async ({ page }) => {
  await page.goto("/app/merchants?group=NO_INVITATION");
  const search = page.getByLabel("Search merchants", { exact: true });
  await typeWithoutNavigation(page, search, "Rafidia");
  await expect(page).toHaveURL(/\/app\/merchants\?group=NO_INVITATION$/);
  await expect.poll(() => countSearches.at(-1)).toBe("Rafidia");
  await expect(tabs(page).getByRole("button", { name: "All 1", exact: true })).toBeVisible();
  await search.fill("nothing like this");
  const emptyState = page.getByRole("status").filter({ hasText: "No merchants match this search." });
  await expect(emptyState).toBeVisible();
  await expect(emptyState.getByRole("button")).toHaveText(["Clear search"]);
  await emptyState.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(merchantsTable(page).getByRole("link", { name: "Fixture Rafidia Boutique", exact: true })).toBeVisible();
});

test("UI-00 clearing a search returns to page 1, never to the page shown before the search", async ({ page }) => {
  paged = true;
  await page.goto("/app/merchants");
  await page.getByRole("navigation", { name: "Pagination" }).getByRole("button", { name: "Next", exact: true }).click();
  await expect.poll(() => listQueries.at(-1)?.get("page")).toBe("2");
  const search = page.getByLabel("Search merchants", { exact: true });
  await search.fill("Rafidia");
  await expect.poll(() => listQueries.at(-1)?.get("search")).toBe("Rafidia");
  expect(listQueries.at(-1)?.get("page")).toBe("1");
  await search.fill("");
  await expect.poll(() => listQueries.at(-1)?.get("search") ?? "").toBe("");
  expect(listQueries.at(-1)?.get("page")).toBe("1");
  await expect(page.getByText("Page 2", { exact: true })).toHaveCount(0);
});

test("UI-00 an empty company list offers one create action and no pagination", async ({ page }) => {
  empty = true;
  await page.goto("/app/merchants");
  const emptyState = page.getByRole("status").filter({ hasText: "No merchants yet." });
  await expect(emptyState.getByRole("link")).toHaveText(["Create merchant"]);
  await expect(emptyState.getByRole("link", { name: "Create merchant" })).toHaveAttribute("href", "/app/merchants/new");
  await expect(page.getByRole("navigation", { name: "Pagination" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(1);
});

test("OD-14 Operations sees merchants without fees, create or row actions", async ({ page }) => {
  role = "OPERATIONS";
  await page.goto("/app/merchants");
  await expect(merchantsTable(page).getByRole("link", { name: "Fixture Rafidia Boutique", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Delivery fee" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create merchant" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Actions for / })).toHaveCount(0);
  await page.goto("/app/merchants/new");
  await expect(page.getByText("Your account cannot perform this operation.").first()).toBeVisible();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveCount(0);
});

test("OD-45 / OD-28 merchant creation is a full page with sections, read-only currency, policy help and phone validation", async ({ page }) => {
  await page.goto("/app/merchants");
  await page.getByRole("link", { name: "Create merchant", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/merchants\/new$/);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Merchants" })).toHaveAttribute("href", "/app/merchants");
  for (const section of ["Business", "Contact", "Pickup address", "Fees & policies", "Owner invitation"])
    await expect(page.getByRole("group", { name: section, exact: true })).toBeVisible();
  // OD-02: the company currency is shown, never chosen.
  const currency = page.getByLabel("Currency", { exact: true });
  await expect(currency).toHaveValue("₪ ILS");
  await expect(currency).toHaveAttribute("readonly", "");
  for (const [label, hint] of [
    ["Fee payer", "Who pays the delivery fee"],
    ["Return fee policy", "When a returned parcel is charged"],
  ]) {
    const field = page.getByLabel(label, { exact: true });
    const describedBy = await field.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    await expect(page.locator(`[id="${describedBy?.split(" ")[0]}"]`)).toContainText(hint);
  }
  // Raw coordinates are not primary fields.
  await expect(page.getByLabel("Latitude", { exact: true })).toBeHidden();
  await page.getByLabel("Business name", { exact: true }).fill("Fixture New Shop");
  await page.getByLabel("Contact person", { exact: true }).fill("Fixture Owner");
  await page.getByLabel("Phone", { exact: true }).fill("+000000000");
  await page.getByRole("button", { name: "Create merchant", exact: true }).click();
  await expect(page.getByLabel("Phone", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter a valid Palestinian or Israeli mobile number.")).toBeVisible();
  await expect(page.getByText("Choose a city or town from the list.")).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByLabel("Phone", { exact: true }).fill("0599 123 456");
  await page.getByRole("combobox", { name: "City or town", exact: true }).fill("Nablus");
  await page.getByRole("option", { name: /^Nablus/ }).first().click();
  await page.getByLabel("Area or street", { exact: false }).fill("Rafidia Street");
  await page.getByLabel("Delivery fee", { exact: true }).fill("20");
  await page.getByLabel("Owner email", { exact: false }).fill("owner@example.com");
  await page.getByRole("button", { name: "Create merchant", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Merchant created." })).toBeVisible();
  expect(writes[0]).toMatchObject({
    method: "POST",
    path: "/merchants/business",
    body: { name: "Fixture New Shop", phone: "+970599123456", pickupLocality: "Nablus", pickupArea: "Rafidia Street", deliveryFee: "20", currency: "ILS", active: true },
  });
  expect(writes[0].body).not.toHaveProperty("companyId");
  expect(writes[1]).toMatchObject({ method: "POST", path: `/operations/merchants/${merchantId}/invitations`, body: { email: "owner@example.com", role: "OWNER" } });
  await expect(page.getByLabel("Activation link", { exact: true })).toHaveValue(`https://app.fleetora.test/merchant/activate#token=${token}`);
  await page.getByRole("link", { name: "Open merchant", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
});

test("UI-00 merchant edit is a full page that asks before discarding unsaved changes and saves with the revision", async ({ page }) => {
  await page.goto(`/app/merchants/${merchantId}/edit`);
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue("Fixture Rafidia Boutique");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("059 910 0202");
  await page.getByLabel("Business name", { exact: true }).fill("Fixture Renamed Boutique");
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Merchants" }).click();
  const confirm = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}/edit$`));
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  expect(writes).toEqual([expect.objectContaining({ method: "PATCH", path: `/merchants/business/${merchantId}`, body: expect.objectContaining({ name: "Fixture Renamed Boutique", phone: "+970599100202", revision: 3, pickupLocality: "نابلس" }) })]);
});

test("OD-45 clearing only the pickup pin guards unsaved changes and saves its removal", async ({ page }) => {
  await page.goto(`/app/merchants/${merchantId}/edit`);
  await page.getByRole("button", { name: "Clear pin", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Keep editing", exact: true }).click();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  expect(writes).toHaveLength(1);
  expect(writes[0].body).not.toHaveProperty("latitude");
  expect(writes[0].body).not.toHaveProperty("longitude");
});

test("OD-45 manual pickup coordinates and landmark reach the merchant write", async ({ page }) => {
  await page.goto(`/app/merchants/${merchantId}/edit`);
  await page.getByText("Manual coordinates", { exact: true }).click();
  await page.getByLabel("Latitude", { exact: true }).fill("31.9038");
  await page.getByLabel("Longitude", { exact: true }).fill("35.2034");
  await page.getByLabel("Nearby landmark", { exact: false }).fill("Next to the pharmacy");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  expect(writes[0].body).toMatchObject({ latitude: 31.9038, longitude: 35.2034, pickupLandmark: "Next to the pharmacy" });
});

for (const locale of ["ar", "en"] as const)
  for (const width of [390, 1440])
  test(`UI-00 merchants list and form fit ${width}px in ${locale.toUpperCase()}`, async ({ page, context }, testInfo) => {
    // Evidence screenshots go to .task-work/ when the runner names it (UI-00).
    const shot = (name: string) => path.join(process.env.MERCHANTS_SCREENSHOTS ?? testInfo.outputDir, name);
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/app/merchants");
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.getByRole("table").getByRole("link").first()).toBeVisible();
    await expect(page.locator("nav button[aria-pressed=true]")).toContainText("2");
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.screenshot({ path: shot(`list-${locale}-${width}.png`), fullPage: true });
    await page.goto("/app/merchants/new");
    await expect(page.getByRole("group").first()).toBeVisible();
    await expect(page.getByTestId("hq-map")).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.screenshot({ path: shot(`form-${locale}-${width}.png`), fullPage: true });
  });
