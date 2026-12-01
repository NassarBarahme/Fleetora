import { chooseSelect } from "@/tests/select-option";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { typeWithoutNavigation } from "@/tests/focus-retention";

// Explicit isolated HTTP fixtures; real database/browser integration lives in backend/test/merchant-browser.ts.
const companyId = "10000000-0000-4000-8000-000000000001";
const merchantId = "10000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000003";
const shipmentId = "10000000-0000-4000-8000-000000000004";
const user = {
  id: "workflow-admin",
  name: "Workflow fixture admin",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: companyId,
  company: { id: companyId, name: "Workflow fixture company", currency: "ILS" },
};
let server: Server;
let status: string,
  error: boolean,
  delay: boolean,
  hasNext: boolean,
  empty: boolean,
  canApprove: boolean,
  changed: boolean;
let writes: { path: string; body: Record<string, unknown> }[];
let sessionRole: string;
// Requests are tagged with the bearer that sent them: server-side calls still in
// flight from a previous test's page must not be attributed to the current one.
let requested: { path: string; bearer: string }[];
let accessToken: string;
let statusQueries: (string | null)[], searchQueries: (string | null)[], countSearches: (string | null)[];
function pickup() {
  return {
    id,
    companyId,
    merchantId,
    method: "COMPANY_PICKUP",
    status,
    revision: 1,
    pickupAddress: "Fixture pickup address",
    // Hebron is UTC+2 on 15/11/2026: 9:26-11:26 AM.
    preferredFrom: "2026-11-15T07:26:00Z",
    preferredTo: "2026-11-15T09:26:00Z",
    parcels: [
      {
        id: "10000000-0000-4000-8000-000000000005",
        shipmentId,
        companyId,
        merchantId,
        receipt: "PENDING",
      },
      {
        id: "10000000-0000-4000-8000-000000000006",
        shipmentId: "10000000-0000-4000-8000-000000000007",
        companyId,
        merchantId,
        receipt: "PENDING",
      },
    ],
  };
}
const change = {
  id,
  companyId,
  merchantId,
  shipmentId,
  kind: "AMEND",
  reason: "Fixture address correction",
  createdAt: "2026-10-22T09:00:00Z",
  proposed: { destination: "Fixture proposed address" },
};
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (url.pathname === "/operation-lookups")
      return res.end(JSON.stringify({ success: true, data: { companyId, items: [{ id: "10000000-0000-4000-8000-000000000020", label: "Fixture pickup driver", detail: "0590000000" }], selected: null } }));
    requested.push({
      path: url.pathname,
      bearer: String(req.headers.authorization ?? "").replace(/^Bearer /, ""),
    });
    const end = (data: unknown) =>
      res.end(JSON.stringify({ success: true, data }));
    if (url.pathname === "/auth/session")
      return end(
        changed
          ? {
              ...user,
              orgId: "other-company",
              company: { id: "other-company", name: "Changed fixture company", currency: "ILS" },
            }
          : { ...user, role: sessionRole },
      );
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "POST")
      writes.push({ path: url.pathname, body: raw ? JSON.parse(raw) : {} });
    if (delay) await new Promise((resolve) => setTimeout(resolve, 700));
    if (error)
      return res
        .writeHead(503)
        .end(
          JSON.stringify({ message: "private diagnostic must stay private" }),
        );
    if (url.pathname === "/pickups/counts") {
      countSearches.push(url.searchParams.get("search"));
      if (url.searchParams.get("search") === "no match")
        return end({ companyId, total: 0, counts: { REQUESTED: 0, PROPOSED: 0, CONFIRMED: 0, RECEIVED: 0, CANCELLED: 0 } });
      return end({ companyId, total: empty ? 0 : 1, counts: { REQUESTED: 0, PROPOSED: 0, CONFIRMED: 0, RECEIVED: 0, CANCELLED: 0, ...(empty ? {} : { [status]: 1 }) } });
    }
    if (url.pathname === "/pickups") {
      const wanted = url.searchParams.get("status");
      statusQueries.push(wanted);
      const term = url.searchParams.get("search");
      searchQueries.push(term);
      if (term && !"Fixture Merchant Store Fixture pickup address".toLowerCase().includes(term.toLowerCase()))
        return end({ companyId, items: [], hasNext: false });
      const { parcels: _parcels, ...row } = pickup();
      void _parcels;
      return end({
        companyId,
        items: empty || url.searchParams.get("page") === "2" || (wanted && wanted !== status) ? [] : [{
          ...row,
          merchantName: "Fixture Merchant Store",
          driverName: status === "CONFIRMED" ? "Fixture pickup driver" : null,
          parcelCount: 2,
          actions: {
            review: sessionRole !== "WAREHOUSE" && ["REQUESTED", "PROPOSED", "CONFIRMED"].includes(status),
            receive: status === "CONFIRMED",
          },
        }],
        hasNext,
      });
    }
    if (url.pathname === `/pickups/${id}/review`) {
      status = "CONFIRMED";
      return end({ companyId, pickup: pickup() });
    }
    if (url.pathname === `/pickups/${id}/receipts`)
      return end({ companyId, pickup: pickup() });
    if (url.pathname === `/pickups/${id}`)
      return end({ companyId, pickup: pickup() });
    if (url.pathname === "/parcel-requests")
      return end({ companyId, total: empty ? 0 : 1, items: empty ? [] : [{ ...change, merchantName: "Fixture Merchant Store", trackingNumber: "4827391052" }] });
    if (url.pathname === `/parcel-requests/${id}/review`)
      return end({ companyId, reviewed: true });
    if (url.pathname === `/parcel-requests/${id}`)
      return end({
        companyId,
        request: change,
        parcel: {
          id: shipmentId,
          companyId,
          merchantId,
          destination: "Fixture current address",
        },
        parcelRevision: 3,
        previousFee: "15.00",
        proposedFee: "18.00",
        currency: "ILS",
        returnFee: "5.00",
        canApprove,
        pricing: {
          pricingVersion: "a".repeat(64),
          finalCustomerAmount: "150.00",
        },
      });
    if (url.pathname === "/merchant-settlement-requests")
      return end({
        companyId,
        items: empty
          ? []
          : [
              {
                id,
                companyId,
                merchantId,
                merchantName: "Fixture Merchant Store",
                notes: "Fixture settlement request",
                createdAt: change.createdAt,
              },
            ],
        total: empty ? 0 : 1,
      });
    if (url.pathname === `/merchant-settlement-requests/${id}/review`) {
      empty = true;
      return end({ companyId, reviewed: true });
    }
    if (url.pathname === "/drivers")
      return end({ items: [], page: 1, pageSize: 25, total: 0, totalPages: 0 });
    return res.writeHead(404).end(JSON.stringify({ success: false }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(3101, "127.0.0.1", resolve);
  });
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  sessionRole = "COMPANY_ADMIN";
  requested = [];
  statusQueries = [];
  searchQueries = [];
  countSearches = [];
  accessToken = `workflow-fixture-${randomUUID()}`;
  status = "REQUESTED";
  error = false;
  delay = false;
  hasNext = false;
  empty = false;
  canApprove = true;
  changed = false;
  writes = [];
  await context.addCookies([
    {
      name: "fleetora_access",
      value: accessToken,
      url: "http://localhost:3100",
      httpOnly: true,
    },
  ]);
});

test("pickup cancellation of the dialog writes nothing, while explicit confirmation submits the reviewed slot", async ({
  page,
}) => {
  await page.goto("/app/pickups");
  await page
    .getByRole("button", { name: "Review request", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Review pickup request",
    exact: true,
  });
  await expect(dialog.getByText("Fixture pickup address")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  expect(writes).toEqual([]);
  await page
    .getByRole("button", { name: "Review request", exact: true })
    .click();
  await dialog.getByLabel("Window start", { exact: true }).fill("01/11/2026");
  await dialog.getByLabel("Time for Window start", { exact: true }).fill("10:00 AM");
  await dialog.getByLabel("Window end", { exact: true }).fill("01/11/2026");
  await dialog.getByLabel("Time for Window end", { exact: true }).fill("12:00 PM");
  await dialog.getByRole("combobox", { name: "Drivers", exact: true }).click();
  await dialog.getByRole("option", { name: /Fixture pickup driver/ }).click();
  await dialog
    .getByRole("button", { name: "Save reviewed action", exact: true })
    .click();
  await expect(
    dialog.getByRole("status").filter({ hasText: "Request updated." }),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    path: `/pickups/${id}/review`,
    body: { action: "CONFIRM", revision: 1, workerId: "10000000-0000-4000-8000-000000000020" },
  });
  expect(writes[0].body).not.toHaveProperty("companyId");
});
test("UX-01 pickup driver search retains focus for each Arabic character", async ({ page }) => {
  await page.goto("/app/pickups");
  await page.getByRole("button", { name: "Review request", exact: true }).click();
  await typeWithoutNavigation(page, page.getByRole("dialog").getByRole("combobox", { name: "Drivers", exact: true }));
  await expect(page.getByRole("option")).not.toHaveCount(0);
});

test("physical receipt submits only explicitly reviewed parcels and requires discrepancy notes", async ({
  page,
}) => {
  status = "CONFIRMED";
  await page.goto("/app/pickups");
  await page
    .getByRole("button", { name: "Record receipt", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Action", { exact: true })).toContainText("Record physical receipt");
  await chooseSelect(dialog
    .getByLabel("Receipt result", { exact: true })
    .first(), "MISSING");
  await dialog
    .getByRole("button", { name: "Save reviewed action", exact: true })
    .click();
  expect(writes).toEqual([]);
  await dialog
    .getByLabel("Receipt notes", { exact: true })
    .first()
    .fill("Fixture parcel absent at handoff");
  await dialog
    .getByRole("button", { name: "Save reviewed action", exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({
    path: `/pickups/${id}/receipts`,
    body: {
      revision: 1,
      parcels: [
        {
          parcelId: shipmentId,
          receipt: "MISSING",
          notes: "Fixture parcel absent at handoff",
        },
      ],
    },
  });
});

test("financial preview requires an explicit decision and keeps final collection inclusive", async ({
  page,
}) => {
  await page.goto("/app/requests");
  await page
    .getByRole("button", { name: "Review financial impact", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("150.00 ILS", { exact: true })).toBeVisible();
  await expect(dialog.getByText("18.00 ILS", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Fixture proposed address")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Record decision", exact: true })
    .click();
  expect(writes).toEqual([]);
  await chooseSelect(dialog
    .getByLabel("Explicit decision", { exact: true }), "APPROVE");
  await dialog
    .getByLabel("Review reason", { exact: true })
    .fill("Reviewed fixture price and address");
  await dialog
    .getByRole("button", { name: "Record decision", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(writes).toEqual([
    {
      path: `/parcel-requests/${id}/review`,
      body: {
        action: "APPROVE",
        parcelRevision: 3,
        pricingVersion: "a".repeat(64),
        reason: "Reviewed fixture price and address",
      },
    },
  ]);
});

test("unavailable approval can be rejected and settlement review never claims payment", async ({
  page,
}) => {
  canApprove = false;
  await page.goto("/app/requests");
  await page
    .getByRole("button", { name: "Review financial impact", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Explicit decision", { exact: true }).click();
  await expect(
    dialog.getByRole("option", {
      name: "Approve reviewed changes",
      exact: true,
    }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await chooseSelect(dialog
    .getByLabel("Explicit decision", { exact: true }), "REJECT");
  await dialog
    .getByLabel("Review reason", { exact: true })
    .fill("Current terms unavailable");
  await dialog
    .getByRole("button", { name: "Record decision", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(writes[0].body.action).toBe("REJECT");
  await page.getByRole("tab", { name: /^Settlement/ }).click();
  await page
    .getByRole("button", { name: "Mark reviewed", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Marked as reviewed. No money was paid." }),
  ).toBeVisible();
  expect(writes).toHaveLength(2);
});

test("pickup loading, private-error recovery, and pagination remain usable", async ({
  page,
}) => {
  delay = true;
  error = true;
  await page.goto("/app/pickups");
  await expect(
    page.getByRole("status").filter({ hasText: "Loading pickup requests" }),
  ).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "temporarily unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByText("private diagnostic must stay private"),
  ).toHaveCount(0);
  error = false;
  delay = false;
  hasNext = true;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Fixture Merchant Store")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByText("No pickup requests on this page."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(page.getByText("Fixture Merchant Store")).toBeVisible();
});

test("Arabic mobile dialogs fit the viewport and changed sessions hide previous tenant data", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .context()
    .addCookies([
      { name: "fleetora_locale", value: "ar", url: "http://localhost:3100" },
    ]);
  await page.goto("/app/requests");
  await page
    .getByRole("button", { name: "مراجعة الأثر المالي", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("القرار الصريح", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  expect(writes).toEqual([]);
  changed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Fixture address correction")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('Operations sees only parcel requests and never dispatches financial request reads', async ({ page }) => {
  sessionRole = 'OPERATIONS';
  await page.goto('/app/requests');
  await expect(page.getByRole('button', { name: 'Review financial impact', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark reviewed', exact: true })).toHaveCount(0);
  const own = requested.filter(request => request.bearer === accessToken).map(request => request.path);
  expect(own).toContain('/parcel-requests');
  expect(own.filter(path => path.startsWith('/merchant-settlement-requests'))).toEqual([]);
});

test("accountant sees only the settlement-request queue without errors or parcel-change calls", async ({
  page,
}) => {
  sessionRole = "ACCOUNTANT";
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await page.goto("/app/requests");
  await expect(
    page.getByRole("button", { name: "Mark reviewed", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review financial impact", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/not permitted|access required|forbidden/i)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Merchant requests", exact: true })).toBeVisible();
  const own = requested
    .filter((request) => request.bearer === accessToken)
    .map((request) => request.path);
  expect(own).toContain("/merchant-settlement-requests");
  expect(own.filter((path) => path.startsWith("/parcel-requests"))).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

test("OD-42 pickup list: status tabs with counts in the URL, merchant name, parcel count, compact window and no internal ids", async ({ page }) => {
  await page.goto("/app/pickups");
  const tabs = page.getByRole("navigation", { name: "Pickup status", exact: true });
  for (const [label, count] of [["All", "1"], ["Needs review", "1"], ["Waiting for merchant", "0"], ["Scheduled", "0"], ["Completed", "0"]])
    await expect(tabs.getByRole("button", { name: `${label} ${count}`, exact: true })).toBeVisible();
  const table = page.getByRole("region", { name: "Pickup requests", exact: true });
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
  await expect(table.getByRole("cell", { name: "2", exact: true })).toBeVisible();
  await expect(table.getByText("15/11 · 9:26–11:26 AM")).toBeVisible();
  await expect(table.getByText(id.slice(0, 8))).toHaveCount(0);
  await expect(table.locator('[data-status="REQUESTED"]')).toHaveAttribute("data-tone", "warning");
  await expect(page.getByRole("button", { name: /^Refresh/ })).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Pagination", exact: true })).toHaveCount(0);
  await tabs.getByRole("button", { name: "Scheduled 0", exact: true }).click();
  await expect(page).toHaveURL(/[?&]status=CONFIRMED/);
  await expect.poll(() => statusQueries.at(-1)).toBe("CONFIRMED");
  await expect(page.getByText("No scheduled pickups.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show all pickups", exact: true })).toHaveCount(1);
  await page.goBack();
  await expect(tabs.getByRole("button", { name: "All 1", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("OD-42 completed pickups are view only; the whole row opens the record", async ({ page }) => {
  status = "RECEIVED";
  await page.goto("/app/pickups");
  const table = page.getByRole("region", { name: "Pickup requests", exact: true });
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
  await expect(table.getByRole("button", { name: /Review request|Record receipt/ })).toHaveCount(0);
  await table.getByText("Fixture Merchant Store").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Fixture pickup address")).toBeVisible();
  await expect(dialog.getByLabel("Action", { exact: true })).toHaveCount(0);
});

test("warehouse sees only the receipt action the server allows", async ({ page }) => {
  sessionRole = "WAREHOUSE";
  await page.goto("/app/pickups");
  const table = page.getByRole("region", { name: "Pickup requests", exact: true });
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
  await expect(table.getByRole("button", { name: "Review request", exact: true })).toHaveCount(0);
});

test("empty pickup list shows one action and no pagination", async ({ page }) => {
  empty = true;
  await page.goto("/app/pickups");
  await expect(page.getByText("No pickup requests yet.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Pagination", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Refresh/ })).toHaveCount(1);
});

test("merchant requests: one refresh, tabs with pending counts, names instead of ids, plain settlement copy", async ({ page }) => {
  await page.goto("/app/requests");
  const tabs = page.getByRole("tablist", { name: "Merchant requests", exact: true });
  await expect(tabs.getByRole("tab", { name: "Edit & cancel 1", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(tabs.getByRole("tab", { name: "Settlement 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Refresh/ })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Fixture Merchant Store", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "482 739 1052", exact: true })).toBeVisible();
  await tabs.getByRole("tab", { name: "Settlement 1", exact: true }).click();
  await expect(page).toHaveURL(/[?&]tab=settlement/);
  await expect(page.getByText("Marking a request as reviewed does not pay the merchant. Create, approve and pay the settlement in Settlements.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Request pagination", exact: true })).toHaveCount(0);
});

test("empty merchant request queues show one action and no pagination", async ({ page }) => {
  empty = true;
  await page.goto("/app/requests");
  await expect(page.getByText("No requests waiting for review.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Request pagination", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Refresh/ })).toHaveCount(1);
});

test("Arabic 390px pickup and request lists fit without horizontal page scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
  await page.goto("/app/pickups");
  await expect(page.getByRole("navigation", { name: "حالة الاستلام", exact: true }).getByRole("button", { name: "بحاجة لمراجعة 1", exact: true })).toBeVisible();
  await expect(page.getByText("15/11 · 9:26–11:26 ص")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/app/requests");
  await expect(page.getByRole("tab", { name: "التعديل والإلغاء 1", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("UI-00 pickup search updates results as you type, server-side, without changing the URL", async ({ page }) => {
  await page.goto("/app/pickups");
  const table = page.getByRole("region", { name: "Pickup requests", exact: true });
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search pickups", exact: true });
  await expect(page.getByRole("button", { name: /^Search$/ })).toHaveCount(0);
  await typeWithoutNavigation(page, search, "مح");
  await search.fill("no match");
  await expect(page.getByText("No pickups match this search.")).toBeVisible();
  await expect.poll(() => searchQueries.at(-1)).toBe("no match");
  await expect.poll(() => countSearches.at(-1)).toBe("no match");
  await expect(page.getByRole("navigation", { name: "Pickup status", exact: true }).getByRole("button", { name: "All 0", exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.has("search")).toBe(false);
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
  await search.fill("pickup address");
  await expect.poll(() => searchQueries.at(-1)).toBe("pickup address");
  await expect(table.getByText("Fixture Merchant Store")).toBeVisible();
});
