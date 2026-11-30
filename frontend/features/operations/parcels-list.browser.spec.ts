import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const companyId = "10000000-0000-4000-8000-000000000001";
const driverId = "10000000-0000-4000-8000-0000000000d1";
const ids = {
  assignable: "10000000-0000-4000-8000-0000000000a1",
  stale: "10000000-0000-4000-8000-0000000000a2",
  legacy: "10000000-0000-4000-8000-0000000000a3",
};
const capabilityKeys = ["view", "manageMerchants", "manageParcels", "manageReturns", "advanceReturns", "warehouseOperations", "collect", "remit", "viewFinance", "createSettlements", "approveSettlements", "paySettlements"];
const reachable = ["CREATED", "RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE", "ASSIGNED", "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE", "RETURNED_TO_MERCHANT", "CANCELLED"];
const noActions = { transitions: [], assign: false, startReturn: false, advanceReturn: false };
const row = (id: string, extra: Record<string, unknown>) => ({
  id, companyId, trackingNumber: "1234567897", merchantId: null, merchantName: "Fictional Merchant", recipientName: "Fictional Recipient",
  recipientPhone: "+970599000001", city: "Fictional City", destination: "Fictional street", status: "AT_WAREHOUSE", custody: "WAREHOUSE",
  workerId: null, driverName: null, revision: 3, currency: "ILS", codAmount: "45.00", deliveryFee: "0.00", returnFee: "0.00", serviceFee: "0.00",
  expectedCustomerTotal: "45.00", collectionRequired: true, createdAt: new Date(Date.now() - 2 * 86400000 - 3600000).toISOString(),
  actions: { transitions: [], assign: true, startReturn: true, advanceReturn: false }, ...extra,
});
const rows = [
  row(ids.assignable, {}),
  row(ids.stale, { trackingNumber: "2345678904", recipientName: "Second Recipient", driverName: "Fictional Driver", workerId: driverId, collectionRequired: false, status: "ASSIGNED" }),
  row(ids.legacy, { trackingNumber: "FL-LEGACY-1", status: "ON_HOLD", actions: noActions }),
];
let backend: Server;
let role = "COMPANY_ADMIN";
let bulkStatus = 200;
let listRequests: URLSearchParams[] = [];
let countRequests: URLSearchParams[] = [];
let writes: { path: string; body: Record<string, unknown> }[] = [];

test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    const send = (data: Record<string, unknown>) => res.end(JSON.stringify({ success: true, data: { companyId, ...data } }));
    if (url.pathname === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id: "10000000-0000-4000-8000-000000000002", name: "Fictional admin", email: null, role, orgId: companyId, company: { id: companyId, name: "Fictional company", currency: "ILS" } } }));
    if (url.pathname === "/parcels/config")
      return send({ capabilities: Object.fromEntries(capabilityKeys.map((key) => [key, role === "COMPANY_ADMIN" || key === "view" || key === "viewFinance"])), transitions: {}, currencies: ["ILS"] });
    if (url.pathname === "/operation-lookups") {
      const items = url.searchParams.get("kind") === "drivers" ? [{ id: driverId, label: "Fictional Driver", detail: "+970599000009" }] : [];
      return send({ items, selected: items.find((item) => item.id === url.searchParams.get("selected")) ?? null });
    }
    if (url.pathname === "/parcels/status-counts") {
      countRequests.push(url.searchParams);
      return send({ total: 30, statuses: reachable.map((status) => ({ status, count: status === "AT_WAREHOUSE" ? 12 : status === "ASSIGNED" ? 4 : 1 })), legacy: [{ status: "ON_HOLD", count: 5 }] });
    }
    if (url.pathname === "/parcels/bulk-assignment") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      writes.push({ path: url.pathname, body });
      if (bulkStatus !== 200) return res.writeHead(bulkStatus).end(JSON.stringify({ message: "private fixture diagnostic" }));
      const results = body.items.map((item: { id: string }) => item.id === ids.stale
        ? { id: item.id, ok: false, error: { statusCode: 409, message: "Record changed. Reload before retrying" } }
        : { id: item.id, ok: true, status: "ASSIGNED", revision: 4 });
      const succeeded = results.filter((result: { ok: boolean }) => result.ok).length;
      return send({ workerId: body.workerId, succeeded, failed: results.length - succeeded, results });
    }
    if (url.pathname === "/parcels") {
      listRequests.push(url.searchParams);
      const page = Number(url.searchParams.get("page") ?? 1);
      const visible = role === "COMPANY_ADMIN" ? rows : rows.map((item) => ({ ...item, actions: noActions }));
      return send({ items: page === 1 ? visible : [row(ids.assignable, { trackingNumber: "FL-PAGE-TWO" })], page, pageSize: 25, hasNext: page === 1, total: 30 });
    }
    return send({ items: [], page: 1, pageSize: 25, hasNext: false });
  });
  await new Promise<void>((resolve) => backend.listen(3101, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  role = "COMPANY_ADMIN";
  bulkStatus = 200;
  listRequests = [];
  countRequests = [];
  writes = [];
  await context.addCookies([{ name: "fleetora_access", value: "isolated-parcels-fixture", url: "http://localhost:3100", httpOnly: true }]);
});
async function openList(page: Page, query = "") {
  await page.goto(`/app/parcels${query}`);
  await expect(page.getByRole("table", { name: "Parcels" })).toBeVisible();
  // Filters must not reload the document: a marker on window survives in-place updates.
  await page.evaluate(() => { (window as unknown as Record<string, boolean>).__parcelsMarker = true; });
}
const marker = (page: Page) => page.evaluate(() => (window as unknown as Record<string, boolean>).__parcelsMarker === true);

test("OD-26/OD-27 columns, live tab counts and legacy rows read correctly", async ({ page }) => {
  await openList(page);
  const tabs = page.getByRole("navigation", { name: "Parcel status" });
  await expect(tabs.getByRole("button", { name: "All 30" })).toHaveAttribute("aria-pressed", "true");
  await expect(tabs.getByRole("button", { name: "At warehouse 12" })).toBeVisible();
  await expect(tabs.getByRole("button")).toHaveCount(12);
  await expect(tabs.getByText("On hold")).toHaveCount(0);
  const table = page.getByRole("table", { name: "Parcels" });
  for (const header of ["Tracking", "Merchant", "Recipient", "Destination", "Driver", "Status", "COD", "Age"])
    await expect(table.getByRole("columnheader", { name: header, exact: true })).toBeVisible();
  const first = table.getByRole("row").nth(1);
  await expect(first.getByRole("link", { name: "123 456 7897" })).toBeVisible();
  for (const text of ["Fictional Merchant", "Fictional Recipient", "+970599000001", "Fictional City", "Unassigned", "At warehouse", "45 ₪", "2 days ago"])
    await expect(first.getByText(text, { exact: true })).toBeVisible();
  await expect(table.getByRole("row").nth(2).getByText("No collection", { exact: true })).toBeVisible();
  await expect(table.getByRole("row").nth(2).getByText("Fictional Driver", { exact: true })).toBeVisible();
  await expect(table.getByRole("row").nth(3).getByText("On hold", { exact: true })).toBeVisible();
  await expect(page.getByText("Showing 1–3 of 30", { exact: true })).toBeVisible();
});

test("OD-26 tabs, multi-status filter, sorting and paging update in place and sync the URL", async ({ page }) => {
  await openList(page);
  await page.getByRole("navigation", { name: "Parcel status" }).getByRole("button", { name: "At warehouse 12" }).click();
  await expect(page).toHaveURL(/statuses=AT_WAREHOUSE$/);
  await expect.poll(() => listRequests.at(-1)?.get("statuses")).toBe("AT_WAREHOUSE");
  // Tab counts keep every filter except the status choice.
  expect(countRequests.at(-1)?.has("statuses")).toBe(false);
  await page.getByLabel("Status", { exact: true }).click();
  const popup = page.getByRole("dialog", { name: "Filter by status" });
  for (const group of ["Intake", "Delivery", "Returns", "Closed"]) await expect(popup.getByRole("group", { name: group })).toBeVisible();
  await expect(popup.getByText("On hold")).toHaveCount(0);
  const style = await popup.evaluate((node) => getComputedStyle(node));
  expect(style.overflowY).toBe("auto");
  expect(style.maxHeight).not.toBe("none");
  await popup.getByRole("checkbox", { name: /Delivery failed/ }).check();
  await expect(page).toHaveURL(/statuses=AT_WAREHOUSE%2CFAILED_DELIVERY/);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Destination", exact: true }).click();
  await expect(page).toHaveURL(/sort=city/);
  await expect(page.getByRole("columnheader", { name: "Destination" })).toHaveAttribute("aria-sort", "descending");
  await page.getByRole("button", { name: "Destination", exact: true }).click();
  await expect(page).toHaveURL(/direction=asc/);
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText("FL-PAGE-TWO", { exact: true })).toBeVisible();
  await expect.poll(() => listRequests.at(-1)?.get("sort")).toBe("city");
  expect(await marker(page)).toBe(true);
  // A shared URL restores the same filters.
  await page.reload();
  await expect(page.getByLabel("Status", { exact: true })).toHaveText("2 statuses");
});

test("OD-26 whole row opens details and the row menu shows only server-allowed actions", async ({ page }) => {
  await openList(page);
  const table = page.getByRole("table", { name: "Parcels" });
  await expect(table.getByRole("button", { name: "Parcel actions FL-LEGACY-1" })).toHaveCount(0);
  await table.getByRole("button", { name: "Parcel actions 123 456 7897" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Assign parcel", "Initiate return"]);
  await page.keyboard.press("Escape");
  await table.getByRole("row").nth(2).getByText("Second Recipient").click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${ids.stale}$`));
});

test("BR-107 bulk assignment reports successes and every failure with its reason", async ({ page }) => {
  await openList(page);
  await page.getByRole("checkbox", { name: "Select all parcels on this page" }).check();
  await page.getByRole("checkbox", { name: "Select parcel FL-LEGACY-1" }).uncheck();
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Assign to driver", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Assign to driver" });
  await dialog.getByRole("combobox", { name: "Drivers" }).click();
  await page.getByRole("option", { name: /Fictional Driver/ }).click();
  await dialog.getByRole("button", { name: "Assign parcels", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{ path: "/parcels/bulk-assignment", body: { workerId: driverId, note: null, items: [{ id: ids.assignable, revision: 3 }, { id: ids.stale, revision: 3 }] } }]);
  const results = page.getByRole("alert").filter({ hasText: "1 of 2 parcels assigned." });
  await expect(results).toBeVisible();
  await expect(results.getByText("1 parcels were not assigned:")).toBeVisible();
  await expect(results.getByRole("listitem")).toHaveText(["234 567 8904The parcel changed since the list loaded. Refresh and try again."]);
  await expect(page.getByText("2 selected")).toHaveCount(0);
});

test("BR-107 an uncertain bulk write never claims success", async ({ page }) => {
  bulkStatus = 500;
  await openList(page);
  await page.getByRole("checkbox", { name: "Select parcel 123 456 7897" }).check();
  await page.getByRole("button", { name: "Assign to driver", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Assign to driver" });
  await dialog.getByRole("combobox", { name: "Drivers" }).click();
  await page.getByRole("option", { name: /Fictional Driver/ }).click();
  await dialog.getByRole("button", { name: "Assign parcels", exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "The result is uncertain." })).toBeVisible();
  await expect(page.getByText(/parcels assigned/)).toHaveCount(0);
  await expect(dialog).not.toContainText("private fixture");
});

test("accountant sees the list without selection, bulk assign or row actions", async ({ page }) => {
  role = "ACCOUNTANT";
  await openList(page);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Parcel actions/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create parcel" })).toHaveCount(0);
});

for (const locale of ["en", "ar"] as const)
  test(`UI-00 ${locale} at 390px: no page overflow and the status filter is a bottom sheet`, async ({ page, context }, testInfo) => {
    // Evidence screenshots go to .task-work/ when the runner names it (UI-00).
    const shot = (name: string) => path.join(process.env.PARCELS_SCREENSHOTS ?? testInfo.outputDir, name);
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/parcels");
    await expect(page.locator("table")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (locale === "ar") await expect(page.getByText("بدون تحصيل", { exact: true })).toBeVisible();
    const trigger = page.locator("#filter-status");
    await trigger.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box && Math.round(box.x) === 0 && Math.round(box.width) === 390 && Math.abs(box.y + box.height - 844) <= 1).toBe(true);
    await page.screenshot({ path: shot(`${locale}-390-status-sheet.png`) });
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.screenshot({ path: shot(`${locale}-390.png`), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: shot(`${locale}-desktop.png`), fullPage: true });
  });
