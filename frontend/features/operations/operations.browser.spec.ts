import { chooseSelect } from "@/tests/select-option";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { translate } from "@/lib/i18n";
import { typeWithoutNavigation } from "@/tests/focus-retention";

const companyId = "10000000-0000-4000-8000-000000000001";
const user = {
  id: "10000000-0000-4000-8000-000000000002",
  name: "Fictional company administrator",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: companyId,
  company: { id: companyId, name: "Fictional delivery company", currency: "ILS" },
};
const capabilities = Object.fromEntries(
  [
    "view",
    "manageMerchants",
    "manageParcels",
    "manageReturns",
    "advanceReturns",
    "warehouseOperations",
    "collect",
    "remit",
    "viewFinance",
    "createSettlements",
    "approveSettlements",
    "paySettlements",
  ].map((key) => [key, true]),
);
let backend: Server;
const lookupSearches: string[] = [];
const merchantId = "10000000-0000-4000-8000-000000000010",
  parcelId = "10000000-0000-4000-8000-000000000011",
  driverId = "10000000-0000-4000-8000-000000000012",
  settlementId = "10000000-0000-4000-8000-000000000013",
  collectionId = "10000000-0000-4000-8000-000000000014";
const timestamp = "2026-10-21T10:00:00Z";
const merchant = {
  id: merchantId,
  companyId,
  name: "Fictional Parcel Merchant",
  contactName: "Fictional Contact",
  phone: "+000000001",
  secondaryPhone: null,
  pickupAddress: "Fictional pickup",
  city: "Fictional city",
  latitude: null,
  longitude: null,
  notes: null,
  active: true,
  activationStatus: "ACTIVE",
  legacyActivation: true,
  currency: "ILS",
  deliveryFee: "15.00",
  feePayer: "MERCHANT",
  returnFee: "5.00",
  returnFeePolicy: "ON_MERCHANT_HANDOFF",
  serviceFee: "2.00",
  paymentNotes: null,
  revision: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const parcel = {
  id: parcelId,
  companyId,
  trackingNumber: "FL-ISOLATED-UI",
  merchantId,
  merchantReference: "FICTIONAL-ORDER",
  recipientName: "Fictional Recipient",
  recipientPhone: "+000000002",
  city: "Fictional city",
  destination: "Fictional destination",
  description: "Fictional test goods",
  pieces: 1,
  codAmount: "100.00",
  deliveryFee: "15.00",
  returnFee: "5.00",
  serviceFee: "2.00",
  feePayer: "MERCHANT",
  expectedCustomerTotal: "100.00",
  currency: "ILS",
  priority: "NORMAL",
  workerId: driverId,
  status: "OUT_FOR_DELIVERY",
  custody: "DRIVER",
  locationLabel: "Fictional warehouse handoff",
  locationSource: "MANUAL_HANDOFF",
  locationUpdatedAt: timestamp,
  attemptCount: 0,
  revision: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};
// FR-SH-06 presentation DTO as served by GET /parcels/:id/events.
const historyEvent = (
  index: number,
  event: string,
  extra: Record<string, unknown> = {},
) => ({
  id: `10000000-0000-4000-8000-0000000000${String(30 + index)}`,
  shipmentId: parcelId,
  event,
  occurredAt: timestamp,
  fromStatus: "CREATED",
  toStatus: "CREATED",
  custody: "MERCHANT",
  locationLabel: null,
  actor: { name: "Fictional Operator", role: "OPERATIONS" },
  oldWorkerName: null,
  newWorkerName: null,
  reason: null,
  note: null,
  changes: [],
  ...extra,
});
const historyEvents = [
  historyEvent(0, "PARCEL_CREATED", { actor: null }),
  historyEvent(1, "MERCHANT_PARCEL_EDITED", {
    actor: { name: "Fictional Merchant Owner", role: "MERCHANT" },
    changes: [
      {
        field: "destination",
        from: "Fictional old address with a deliberately long street description that must wrap",
        to: "Fictional destination",
      },
      { field: "finalCustomerAmount", from: "150.00", to: "180.00" },
    ],
  }),
  historyEvent(2, "DRIVER_ASSIGNED", {
    fromStatus: "AT_WAREHOUSE",
    toStatus: "ASSIGNED",
    oldWorkerName: "Fictional First Driver",
    newWorkerName: "Fictional Driver",
  }),
  historyEvent(3, "STATUS_CHANGED", {
    fromStatus: "OUT_FOR_DELIVERY",
    toStatus: "FAILED_DELIVERY",
    reason: "Recipient did not answer the phone",
    custody: "DRIVER",
  }),
  historyEvent(4, "CUSTODY_RECORDED", {
    fromStatus: "FAILED_DELIVERY",
    toStatus: "FAILED_DELIVERY",
    custody: "WAREHOUSE",
    note: "Fictional parcel received",
    locationLabel: "Company warehouse",
  }),
  historyEvent(5, "PARCEL_EDITED", {
    changes: [
      {
        field: "merchantReference",
        from: `OLD-${"7".repeat(70)}`,
        to: `NEW-${"8".repeat(70)}`,
      },
    ],
  }),
];
const collection = {
  id: collectionId,
  companyId,
  shipmentId: parcelId,
  merchantId,
  workerId: driverId,
  currency: "ILS",
  amount: "100.00",
  goodsAmount: "100.00",
  method: "CASH",
  reference: "Fixture receipt",
  recordedBy: user.id,
  collectedAt: timestamp,
  remittedAt: null,
};
const lines = [
  {
    id: "10000000-0000-4000-8000-000000000020",
    shipmentId: parcelId,
    kind: "GOODS",
    amount: "100.00",
    reason: "Fixture goods",
  },
  {
    id: "10000000-0000-4000-8000-000000000021",
    shipmentId: parcelId,
    kind: "DELIVERY_FEE",
    amount: "-17.00",
    reason: "Fixture fee",
  },
];
const settlement = {
  id: settlementId,
  companyId,
  merchantId,
  currency: "ILS",
  status: "FINALIZED",
  grossCollected: "100.00",
  deliveryFees: "17.00",
  returnFees: "0.00",
  adjustments: "0.00",
  netPayable: "83.00",
  revision: 2,
  createdAt: timestamp,
  lines,
  payments: [],
};
let balanceAmount: string;
let parcelOverride: Record<string, unknown>;
let returnedFixture: Record<string, unknown> | null;
let activeRole: string;
let status: number;
let empty: boolean;
let delay: number;
let uncertain: boolean;
const pricingZone = {
  id: "10000000-0000-4000-8000-00000000000a",
  companyId,
  name: "Fixture zone",
  city: "Fixture city",
  currency: "ILS",
  active: true,
  revision: 1,
  baseFee: "15.00",
};
let quotes: Record<string, unknown>[] = [];
let writeValidationMessages: string[] | null = null;
let writes: { path: string; body: Record<string, unknown> }[];
test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/session")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            ...user,
            role: activeRole,
            ...(activeRole === "PLATFORM_ADMIN"
              ? { orgId: null, company: null }
              : {}),
          },
        }),
      );
    if (req.url === "/parcels/config")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            companyId,
            capabilities: activeRole === "OPERATIONS" ? { ...capabilities, manageMerchants: false, viewFinance: false, collect: false, remit: false, createSettlements: false, approveSettlements: false, paySettlements: false } : capabilities,
            transitions: {},
            currencies: ["ILS", "USD", "EUR", "JOD"],
          },
        }),
      );
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (url.pathname === "/operation-lookups") {
      lookupSearches.push(url.searchParams.get("search") ?? "");
      const kind = url.searchParams.get("kind");
      const items = kind === "merchants" ? [{ id: merchantId, label: merchant.name, detail: merchant.phone }]
        : kind === "zones" ? [{ id: pricingZone.id, label: pricingZone.name, detail: pricingZone.city }]
        : kind === "drivers" ? [{ id: driverId, label: "Fictional Driver", detail: "+000000003" }]
        : kind === "parcels" ? [{ id: parcelId, label: parcel.trackingNumber, detail: parcel.recipientName }]
        : kind === "warehouses" ? [{ id: "10000000-0000-4000-8000-000000000080", label: "Fixture warehouse", detail: "Fixture address" }]
        : kind === "cities" ? [{ id: "Fixture city", label: "Fixture city", detail: "" }] : [];
      return res.end(JSON.stringify({ success: true, data: { companyId, items, selected: items.find(item => item.id === url.searchParams.get("selected")) ?? null } }));
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    // Pricing reads: zone list and the read-only staff quote.
    if (url.pathname === "/merchant-pricing/zones")
      return res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          success: true,
          data: {
            companyId,
            items: [pricingZone],
            page: 1,
            pageSize: 25,
            hasNext: false,
          },
        }),
      );
    if (url.pathname === "/parcels/quote") {
      quotes.push(body);
      return res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          success: true,
          data: {
            companyId,
            quote: {
              deliveryZoneId: pricingZone.id,
              zoneName: pricingZone.name,
              city: pricingZone.city,
              currency: "ILS",
              pricingVersion: "d".repeat(64),
              finalCustomerAmount: body.finalCustomerAmount,
              baseDeliveryFee: "15.00",
              discount: "0.00",
              promotionDiscount: "0.00",
              deliveryFee: "15.00",
              expectedMerchantProceeds: "135.00",
            },
          },
        }),
      );
    }
    if (req.method !== "GET") {
      writes.push({ path: url.pathname, body });
      if (url.pathname === "/parcels" && writeValidationMessages) return res.writeHead(400).end(JSON.stringify({ message: writeValidationMessages }));
      if (url.pathname === "/financial/adjustments") balanceAmount = "93.00";
      if (uncertain) {
        req.socket.destroy();
        return;
      }
    }
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (status !== 200)
      return res.writeHead(status).end(
        JSON.stringify({
          message: "private fixture infrastructure diagnostic",
        }),
      );
    let data: Record<string, unknown> = {};
    if (url.pathname === "/settlements/preview")
      data = {
        preview: {
          merchantId,
          currency: "ILS",
          grossCollected: "100.00",
          deliveryFees: "17.00",
          returnFees: "0.00",
          adjustments: "0.00",
          netPayable: "83.00",
          previewHash: "a".repeat(64),
          lines,
        },
      };
    else if (req.method !== "GET")
      data =
        url.pathname === "/financial/adjustments"
          ? {
              entry: {
                id: "10000000-0000-4000-8000-000000000060",
                companyId,
                merchantId,
                currency: "ILS",
                kind: "ADJUSTMENT",
                amount: "10.00",
              },
            }
          : url.pathname.startsWith("/merchants")
            ? { merchant: { ...merchant, ...body } }
            : url.pathname.startsWith("/settlements")
              ? { settlement: { ...settlement, status: "PAID" } }
              : url.pathname.startsWith("/collections")
                ? { collection }
                : { parcel };
    else if (url.pathname === `/merchants/business/${merchantId}`)
      data = {
        merchant,
        statistics: { total: 1, delivered: 0, returns: 0 },
        balances: [
          {
            currency: "ILS",
            balance: balanceAmount,
            eligible: balanceAmount,
            paid: "0.00",
          },
        ],
      };
    else if (url.pathname === `/parcels/${parcelId}`)
      data = {
        parcel: { ...parcel, ...parcelOverride },
        responsibleActor: { name: "Fictional Operator", role: "OPERATIONS" },
        merchant,
        worker: {
          id: driverId,
          fullName: "Fictional Driver",
          phone: "+000000003",
          status: "ACTIVE",
        },
        collection: null,
        returnRecord: returnedFixture,
        events: [],
        attempts: [],
        allowedTransitions: parcelOverride.status === "CREATED" ? ["RECEIVED_FROM_MERCHANT", "CANCELLED"] : [
          "DELIVERED",
          "FAILED_DELIVERY",
          "RETURN_IN_PROGRESS",
        ],
      };
    else if (url.pathname === `/settlements/${settlementId}`)
      data = { settlement };
    else if (url.pathname === "/parcel-operations/dashboard")
      data = {
        counts: {
          total: 1,
          new: 0,
          atWarehouse: 0,
          assigned: 0,
          outForDelivery: 1,
          delivered: 0,
          failedDeliveries: 0,
          pendingReturns: 0,
          returnedToMerchant: 0,
          overdue: 0,
        },
        statusDistribution: [{ status: "OUT_FOR_DELIVERY", count: 1 }],
        needsAttention: { failedDeliveries: 0, unassigned: 0, pendingPickups: 0, pendingReturns: 0 },
        pipeline: [{ status: "OUT_FOR_DELIVERY", count: 1 }],
        legacyCount: 0,
        recentActivity: [],
        attention: [],
        pendingReturns: [],
        money: [],
      };
    else {
      const page = Number(url.searchParams.get("page") ?? 1),
        pageSize = Number(url.searchParams.get("pageSize") ?? 25);
      const rows =
        empty || url.searchParams.get("search") === "missing"
          ? []
          : url.pathname === "/merchants/business"
            ? [merchant]
            : url.pathname === "/parcels"
              ? [
                  {
                    ...parcel,
                    trackingNumber:
                      page === 1 ? parcel.trackingNumber : "FL-PAGE-TWO",
                  },
                ]
              : url.pathname === "/parcels/drivers"
                ? [
                    {
                      id: driverId,
                      companyId,
                      fullName: "Fictional Driver",
                      status: "ACTIVE",
                    },
                  ]
                : url.pathname === "/collections"
                  ? [collection]
                  : url.pathname === "/settlements"
                    ? [settlement]
                    : url.pathname.endsWith("/events")
                      ? historyEvents
                      : [];
      data = {
        items: rows,
        page,
        pageSize,
        hasNext: !empty && page === 1 && url.pathname === "/parcels",
      };
    }
    return res.end(
      JSON.stringify({ success: true, data: { companyId, ...data } }),
    );
  });
  await new Promise<void>((resolve) =>
    backend.listen(3101, "127.0.0.1", resolve),
  );
});
test.afterAll(async () => {
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  quotes = [];
  writeValidationMessages = null;
  balanceAmount = "83.00";
  parcelOverride = {};
  returnedFixture = null;
  activeRole = "COMPANY_ADMIN";
  status = 200;
  empty = false;
  delay = 0;
  uncertain = false;
  writes = [];
  await context.addCookies([
    {
      name: "fleetora_access",
      value: "isolated-operations-fixture",
      url: "http://localhost:3100",
      httpOnly: true,
    },
  ]);
});

test("company admin opens business merchant creation and cancellation makes no change", async ({
  page,
}) => {
  await page.goto("/app/merchants");
  await page
    .getByRole("button", { name: "Create merchant", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create merchant",
    exact: true,
  });
  await expect(
    dialog.getByLabel("Business name", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(0);
});
test("OD-14 Operations sees merchant profiles without commercial or financial controls", async ({ page }) => {
  activeRole = 'OPERATIONS';
  await page.goto('/app/merchants');
  await expect(page.getByRole('link', { name: 'Merchants', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create merchant', exact: true })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Default delivery fee' })).toHaveCount(0);
  await page.getByRole('link', { name: merchant.name, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Business profile', exact: true })).toBeVisible();
  for (const title of ['Commercial terms', 'Balance', 'Merchant statement', 'Merchant app access']) await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit merchant', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Merchant settlements', exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test("merchant form submits real contact and commercial fields without tenant ownership", async ({
  page,
}) => {
  await page.goto("/app/merchants");
  await page
    .getByRole("button", { name: "Create merchant", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create merchant",
    exact: true,
  });
  await dialog
    .getByLabel("Business name", { exact: true })
    .fill("Fictional UI business");
  await dialog
    .getByLabel("Contact person", { exact: true })
    .fill("Fictional contact");
  await dialog.getByLabel("Phone", { exact: true }).fill("+000000004");
  await dialog
    .getByLabel("Pickup address", { exact: true })
    .fill("Fictional pickup address");
  await dialog
    .getByLabel("City / region", { exact: true })
    .fill("Fictional city");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/merchants/${merchantId}$`));
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({
    name: "Fictional UI business",
    feePayer: "MERCHANT",
    deliveryFee: "0.00",
    active: true,
  });
  expect(writes[0].body).not.toHaveProperty("companyId");
});
test("parcel creation submits recipient, merchant and customer notes", async ({
  page,
}) => {
  await page.goto("/app/parcels");
  await page
    .getByRole("button", { name: "Create parcel", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create parcel",
    exact: true,
  });
  await dialog
    .getByLabel("Merchants", { exact: true })
    .click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  for (const [label, value] of [
    ["Recipient name", "Fictional UI recipient"],
    ["Recipient phone", "0591234567"],
    ["Delivery address", "Fictional recipient address"],
    ["Parcel description", "Fictional goods"],
  ])
    await dialog.getByLabel(label, { exact: true }).fill(value);
  await dialog
    .getByRole("textbox", { name: /^Customer notes/ })
    .fill("Call on arrival");
  await expect(dialog.getByLabel("COD goods amount", { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("City / region", { exact: true })).toHaveCount(0);
  await dialog
    .getByLabel("Destination zone", { exact: true })
    .click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await dialog
    .getByLabel("Final amount to collect", { exact: true })
    .fill("150.00");
  const quote = dialog.getByRole("region", { name: "Price quote" });
  await expect(quote).toContainText("15.00");
  await expect(quote).toContainText("150.00");
  await expect(quote).toContainText("135.00");
  expect(quotes.at(-1)).toMatchObject({
    merchantId,
    zoneId: pricingZone.id,
    finalCustomerAmount: "150.00",
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    path: "/parcels",
    body: {
      merchantId,
      recipientName: "Fictional UI recipient",
      customerNotes: "Call on arrival",
      zoneId: pricingZone.id,
      finalCustomerAmount: "150.00",
      pricingVersion: "d".repeat(64),
      collectionMode: "COD",
      pieces: 1,
    },
  });
  expect(writes[0].body).not.toHaveProperty("companyId");
  expect(writes[0].body).not.toHaveProperty("codAmount");
});
test("parcel quote survives duplicate change after choosing amount before merchant and zone", async ({ page }) => {
  await page.goto("/app/parcels");
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await dialog.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await dialog.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await dialog.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await dialog.getByLabel("Final amount to collect", { exact: true }).dispatchEvent("change");
  await expect(dialog.getByRole("region", { name: "Price quote" })).toContainText("135.00");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await dialog.getByLabel("Final amount to collect", { exact: true }).fill("160.00");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect.poll(() => quotes.at(-1)?.finalCustomerAmount).toBe("160.00");
  await expect(dialog.getByRole("region", { name: "Price quote" })).toContainText("160.00");
  expect(writes).toHaveLength(0);
});
async function openQuotedParcel(page: Page) {
  await page.goto("/app/parcels");
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await dialog.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await dialog.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  return dialog;
}

test("parcel quote failure retries and rapid changes cannot show an obsolete quote", async ({ page }) => {
  let fail = true;
  await page.route("**/api/read", async route => {
    const body = route.request().postDataJSON();
    if (body.area === "operationalPricing" && body.operation.kind === "quote") {
      if (fail) return route.fulfill({ status: 503, body: "{}" });
      if (body.operation.finalCustomerAmount === "160.00") {
        await new Promise(resolve => setTimeout(resolve, 900));
      }
    }
    await route.continue();
  });
  const dialog = await openQuotedParcel(page);
  await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  fail = false;
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await dialog.getByLabel("Final amount to collect", { exact: true }).fill("160.00");
  await page.waitForRequest(request => request.url().endsWith("/api/read") && request.postDataJSON()?.operation?.finalCustomerAmount === "160.00");
  await dialog.getByLabel("Final amount to collect", { exact: true }).fill("170.00");
  const quote = dialog.getByRole("region", { name: "Price quote" });
  await expect(quote).toContainText("170.00");
  await expect(quote).not.toContainText("160.00");
  await expect(dialog.locator('[name="pricingVersion"]')).not.toHaveValue("");
});

test("parcel quote timeout aborts the read and retry can acquire the session lock", async ({ page }) => {
  // Stabilized: under full-suite load the real 10 s abort plus a fixed wait for the retried
  // quote exceeded the budget. Drive the abort with the fake clock and wait for the real response.
  await page.clock.install();
  let first = true, held = false;
  await page.route("**/api/read", async route => {
    const body = route.request().postDataJSON();
    if (first && body.area === "operationalPricing" && body.operation.kind === "quote") {
      first = false;
      held = true;
      return;
    }
    await route.continue();
  });
  const dialog = await openQuotedParcel(page);
  await expect.poll(() => held).toBe(true);
  await page.clock.fastForward(10_000);
  await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  const retried = page.waitForResponse(response => response.url().endsWith("/api/read") && response.request().postDataJSON()?.operation?.kind === "quote");
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await retried;
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("parcel recipient and alternate phones validate locally before saving", async ({ page }) => {
  const dialog = await openQuotedParcel(page);
  for (const [label, value] of [["Recipient name", "Fixture recipient"], ["Recipient phone", "+000000009"], ["Delivery address", "Fixture address"], ["Parcel description", "Fixture goods"]]) await dialog.getByLabel(label, { exact: true }).fill(value);
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByLabel("Recipient phone", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect(writes).toHaveLength(0);
  await dialog.getByLabel("Recipient phone", { exact: true }).fill("0591234567");
  await dialog.getByRole("textbox", { name: /^Secondary phone/ }).fill("+000000000");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: /^Secondary phone/ })).toHaveAttribute("aria-invalid", "true");
  expect(writes).toHaveLength(0);
  await dialog.getByRole("textbox", { name: /^Secondary phone/ }).fill("0521234567");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body).toMatchObject({ recipientPhone: "+970591234567", secondaryPhone: "+972521234567" });
});

test("parcel refreshed quote clears a rejected pricing version and permits a clean retry", async ({ page }) => {
  const dialog = await openQuotedParcel(page);
  for (const [label, value] of [["Recipient name", "Fixture recipient"], ["Recipient phone", "0591234567"], ["Delivery address", "Fixture address"], ["Parcel description", "Fixture goods"]]) await dialog.getByLabel(label, { exact: true }).fill(value);
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled();
  writeValidationMessages = ["pricingVersion must match the current quote"];
  await save.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect.poll(() => quotes.length).toBe(2);
  await expect(save).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText("Wait for a current price quote before saving.", { exact: true })).toHaveCount(0);
  writeValidationMessages = null;
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  expect(writes).toHaveLength(2);
  expect(writes[1].body.pricingVersion).toBe("d".repeat(64));
});

for (const locale of ["en", "ar"] as const) test(`parcel backend validation identifies the fields in ${locale}`, async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.goto("/app/parcels");
  await page.getByRole("button", { name: t("Create parcel"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("Merchants"), { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await dialog.getByLabel(t("Final amount to collect"), { exact: true }).fill("150.00");
  await dialog.getByLabel(t("Destination zone"), { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  for (const [label, value] of [["Recipient name", "Fixture recipient"], ["Recipient phone", "0591234567"], ["Delivery address", "Fixture address"], ["Parcel description", "Fixture goods"]] as const) await dialog.getByLabel(t(label), { exact: true }).fill(value);
  await expect(dialog.getByRole("button", { name: t("Save"), exact: true })).toBeEnabled();
  writeValidationMessages = ["recipientPhone private diagnostic", "pieces must be positive", "pricingVersion must be longer"];
  await dialog.getByRole("button", { name: t("Save"), exact: true }).click();
  await expect(dialog.getByLabel(t("Recipient phone"), { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByText(t("Enter a valid Palestinian or Israeli mobile number."), { exact: true })).toBeVisible();
  await expect(dialog.getByText(t("Enter a whole number of pieces from 1 to 1000."), { exact: true })).toBeVisible();
  await expect.poll(() => quotes.length).toBe(2);
  await expect(dialog.getByRole("button", { name: t("Save"), exact: true })).toBeEnabled();
  await expect(dialog.getByText(t("Wait for a current price quote before saving."), { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(t("Enter a valid Palestinian or Israeli mobile number."), { exact: true })).toBeVisible();
  await expect(dialog.getByText(t("Enter a whole number of pieces from 1 to 1000."), { exact: true })).toBeVisible();
  await expect(dialog).not.toContainText("private diagnostic");
});
test("Other return reason requires explanation before sending", async ({
  page,
}) => {
  await page.goto(`/app/parcels/${parcelId}`);
  await page
    .getByRole("button", { name: "Initiate return", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Initiate return",
    exact: true,
  });
  await chooseSelect(dialog
    .getByLabel("Return reason", { exact: true }), "OTHER");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  expect(writes).toHaveLength(0);
  await expect(dialog.getByLabel("Note", { exact: true })).toHaveAttribute(
    "required",
    "",
  );
  await dialog
    .getByLabel("Note", { exact: true })
    .fill("Fictional recipient moved away");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0]).toMatchObject({
    path: "/returns",
    body: {
      parcelId,
      revision: 1,
      reason: "OTHER",
      note: "Fictional recipient moved away",
    },
  });
});

test("zero-COD delivered parcel hides collection when the backend says no money is due", async ({ page }) => {
  parcelOverride = { status: "DELIVERED", codAmount: "0.00", expectedCustomerTotal: "0.00", collectionRequired: false };
  await page.goto(`/app/parcels/${parcelId}`);
  await expect(page.getByRole("heading", { name: "Parcel details", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record COD collection", exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test("zero goods COD still offers collection when the backend requires customer-paid charges", async ({ page }) => {
  parcelOverride = { status: "DELIVERED", codAmount: "0.00", expectedCustomerTotal: "17.00", collectionRequired: true };
  await page.goto(`/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "Record COD collection", exact: true }).click();
  await expect(page.getByRole("dialog").getByLabel("Amount", { exact: true })).toHaveValue("17.00");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toHaveLength(0);
});

test("parcel search and pagination preserve URL filters", async ({ page }) => {
  await page.goto("/app/parcels");
  await expect(page.getByText("FL-ISOLATED-UI", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText("FL-PAGE-TWO", { exact: true })).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search parcels", exact: true })
    .fill("missing");
  await expect(page.getByRole("searchbox").first()).toBeFocused();
  await expect(
    page.getByText("No records match these filters.", { exact: true }),
  ).toBeVisible();
});

test("UX-01 parcel picker retains focus for each Arabic character without route actions", async ({ page }) => {
  await page.goto("/app/parcels");
  await page.getByText("Advanced filters", { exact: true }).click();
  const input = page.getByRole("combobox", { name: "Merchants", exact: true });
  await typeWithoutNavigation(page, input);
  await expect(page.getByRole("option")).not.toHaveCount(0);
});
test("UX-01 parcel list search updates in place and retains focus", async ({ page }) => {
  await page.goto("/app/parcels");
  await typeWithoutNavigation(page, page.getByLabel("Search parcels", { exact: true }));
});
test("UX-01 operations dashboard search and record filters update without navigation", async ({ page }) => {
  await page.goto("/app/operations");
  await typeWithoutNavigation(page, page.locator("#operation-search"));
  await page.getByText("Filters (0)", { exact: true }).click();
  const merchantInput = page.getByRole("combobox", { name: "Merchants", exact: true });
  await typeWithoutNavigation(page, merchantInput);
  await expect(page.getByRole("option")).not.toHaveCount(0);
});
for (const resource of ["merchants", "collections", "settlements", "returns"]) {
  test(`UX-01 ${resource} list and record filters retain Arabic typing focus`, async ({ page }) => {
    await page.goto(`/app/${resource}`);
    await typeWithoutNavigation(page, page.locator("#operation-search"));
    if (resource !== "merchants") {
      await typeWithoutNavigation(page, page.getByRole("combobox", { name: "Merchants", exact: true }));
      await expect(page.getByRole("option")).not.toHaveCount(0);
    }
  });
}
test("UX-01 parcel create merchant/zone, filter driver/city and edit fields keep focus", async ({ page }) => {
  await page.goto("/app/parcels");
  await page.getByText("Advanced filters", { exact: true }).click();
  for (const label of ["Drivers", "City / region"]) {
    const input = page.getByRole("combobox", { name: label, exact: true });
    await typeWithoutNavigation(page, input); await expect(page.getByRole("option")).not.toHaveCount(0); await input.press("Escape");
  }
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  for (const label of ["Merchants", "Destination zone"]) {
    const input = page.getByRole("dialog").getByRole("combobox", { name: label, exact: true });
    await typeWithoutNavigation(page, input); await expect(page.getByRole("option")).not.toHaveCount(0); await input.press("Escape");
  }
});
test("UX-01 assignment and receiving warehouse searches keep focus", async ({ page }) => {
  parcelOverride = { status: "AT_WAREHOUSE", custody: "WAREHOUSE" };
  await page.goto(`/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "Assign parcel", exact: true }).click();
  const driver = page.getByRole("dialog").getByRole("combobox", { name: "Drivers", exact: true });
  await expect(driver).toBeEnabled(); await typeWithoutNavigation(page, driver); await driver.press("Escape");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  parcelOverride = { status: "CREATED", custody: "MERCHANT" };
  await page.reload();
  await page.getByRole("button", { name: "Change status", exact: true }).click();
  await chooseSelect(page.getByRole("dialog").getByLabel("Next status", { exact: true }), "RECEIVED_FROM_MERCHANT");
  await typeWithoutNavigation(page, page.getByRole("dialog").getByRole("combobox", { name: "Receiving warehouse", exact: true }));
});
test("UX-01 editing a parcel keeps the selected merchant while searching", async ({ page }) => {
  parcelOverride = { status: "CREATED", custody: "MERCHANT", pricingMode: "FINAL_INCLUSIVE", deliveryZoneId: pricingZone.id };
  await page.goto(`/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "Edit parcel", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const label of ["Merchants", "Destination zone"]) {
    const input = dialog.getByRole("combobox", { name: label, exact: true });
    await expect(input).toBeEnabled();
    await typeWithoutNavigation(page, input);
    await input.press("Escape");
  }
  await expect(dialog.locator('input[name="merchantId"]')).toHaveValue(merchantId);
});
test("parcel edit resolves the prefilled zone and quotes without any field interaction", async ({ page }) => {
  parcelOverride = { status: "CREATED", custody: "MERCHANT", pricingMode: "FINAL_INCLUSIVE", deliveryZoneId: pricingZone.id, recipientPhone: "+970591234567" };
  await page.route("**/api/read", async route => {
    const body = route.request().postDataJSON();
    if (body.area === "operations" && body.operation?.resource === "lookups" && body.operation.query?.kind === "zones" && body.operation.query?.selected === pricingZone.id) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    await route.continue();
  });
  await page.goto(`/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "Edit parcel", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit parcel", exact: true });
  await expect(dialog.locator('input[name="merchantId"]')).toHaveValue(merchantId);
  await expect(dialog.getByLabel("Final amount to collect", { exact: true })).toHaveValue("100.00");
  await expect(dialog.getByRole("combobox", { name: "Destination zone", exact: true })).toHaveValue(pricingZone.name);
  await expect(dialog.locator('input[name="zoneId"]')).toHaveValue(pricingZone.id);
  await expect(dialog.getByRole("region", { name: "Price quote" })).toContainText("100.00");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(quotes).toEqual([{ merchantId, zoneId: pricingZone.id, finalCustomerAmount: "100.00" }]);
  expect(writes).toHaveLength(0);
});
test("UX-01 collection parcel picker keeps Arabic typing focus", async ({ page }) => {
  await page.goto("/app/collections");
  await page.getByRole("button", { name: "Record COD collection", exact: true }).click();
  await typeWithoutNavigation(page, page.getByRole("dialog").getByRole("combobox", { name: "Parcels", exact: true }));
  await expect(page.getByRole("option")).not.toHaveCount(0);
});

test("parcel advanced filters keep main search visible and auto-apply the selected merchant", async ({ page }) => {
  await page.goto("/app/parcels");
  await expect(page.getByLabel("Search parcels", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Parcel status" })).toBeVisible();
  const merchant = page.getByRole("combobox", { name: "Merchants", exact: true });
  await expect(merchant).not.toBeVisible();
  await page.getByText("Advanced filters", { exact: true }).click();
  await merchant.click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  // OD-26: parcel filters apply on selection, without an Apply button.
  await expect(page.getByRole("button", { name: "Apply filters", exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`merchantId=${merchantId}`));
  await expect(page.getByRole("combobox", { name: "Merchants", exact: true })).toHaveValue("Fictional Parcel Merchant");
});

test("collection picker selects a collectable parcel without a duplicate search field", async ({ page }) => {
  await page.goto("/app/collections");
  await page.getByRole("button", { name: "Record COD collection", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Parcels", exact: true }).fill("FL");
  await dialog.getByRole("option", { name: /FL-ISOLATED-UI/ }).click();
  await expect(dialog.locator('input[name="parcelId"]')).toHaveValue(parcelId);
  await expect(dialog.getByRole("searchbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toHaveLength(0);
});

test("OD-27 generic parcel lookup preserves formatted phone search", async ({ page }) => {
  lookupSearches.length = 0;
  await page.goto("/app/collections");
  await page.getByRole("button", { name: "Record COD collection", exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: "Parcels", exact: true }).fill("059 123 4567");
  await expect.poll(() => lookupSearches.at(-1)).toBe("059 123 4567");
});

for (const locale of ["ar", "en"] as const) test(`OD-27 grouped display and manual checksum validation in ${locale}`, async ({ page, context }) => {
  const old = parcel.trackingNumber;
  parcel.trackingNumber = "4827391055";
  try {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.goto(`/app/parcels/${parcelId}`);
    await expect(page.getByText("482 739 1055", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("482 739 1055", { exact: true }).first()).toHaveAttribute("dir", "ltr");
    await page.goto("/app/collections");
    await page.getByRole("button", { name: translate(locale, "Record COD collection"), exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: locale === "ar" ? "البحث برقم التتبع فقط" : "Search by tracking number only", exact: true }).click();
    const input = dialog.getByRole("combobox", { name: translate(locale, "Parcels"), exact: true });
    await input.fill("4827391056");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(locale === "ar" ? /رقم التتبع غير صالح/ : /Invalid tracking number/)).toBeVisible();
    await input.fill("482 739 1055");
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await dialog.getByRole("option", { name: /482 739 1055/ }).click();
    await expect(dialog.locator('input[name="parcelId"]')).toHaveValue(parcelId);
    expect(writes).toHaveLength(0);
  } finally { parcel.trackingNumber = old; }
});
test("parcel details display persisted custody and timeline; return cancellation records nothing", async ({
  page,
}) => {
  await page.goto(`/app/parcels/${parcelId}`);
  await expect(
    page.getByText("Fictional warehouse handoff", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Note: Fictional parcel received", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Fictional Driver", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Initiate return", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Initiate return",
    exact: true,
  });
  await chooseSelect(dialog
    .getByLabel("Return reason", { exact: true }), "OTHER");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toHaveLength(0);
});
for (const locale of ["en", "ar"] as const)
  for (const mobile of [false, true])
    test(`FR-SH-06 parcel history reads as sentences without IDs or JSON in ${locale} on ${mobile ? "390px" : "desktop"}`, async ({
      page,
      context,
    }) => {
      await context.addCookies([
        { name: "fleetora_locale", value: locale, url: "http://localhost:3100" },
      ]);
      await page.setViewportSize(
        mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      );
      const t = (key: Parameters<typeof translate>[1], values?: Record<string, string>) =>
        translate(locale, key, values);
      const actor = (name: string, role: Parameters<typeof translate>[1]) =>
        t("{name} ({role})", { name: `⁨${name}⁩`, role: t(role) });
      // Long unbroken values must wrap inside their cards, never widen the page.
      parcelOverride = {
        destination: `Fictional-${"unbroken".repeat(14)}-address`,
        merchantReference: `REF-${"9".repeat(70)}`,
        customerNotes: `Note-${"x".repeat(90)}`,
      };
      await page.goto(`/app/parcels/${parcelId}`);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      const history = page
        .getByRole("heading", { name: t("Activity timeline"), exact: true })
        .locator("xpath=ancestor::*[contains(@class,'rounded')][1]");
      const operator = actor("Fictional Operator", "Operations staff");
      for (const sentence of [
        t("Parcel created by {actor}.", { actor: t("System") }),
        t("Parcel details edited by {actor}.", {
          actor: actor("Fictional Merchant Owner", "Merchant"),
        }),
        t("Parcel reassigned from {previous} to {driver} by {actor}.", {
          previous: "⁨Fictional First Driver⁩",
          driver: "⁨Fictional Driver⁩",
          actor: operator,
        }),
        t("Failed delivery attempt recorded by {actor}.", { actor: operator }),
        t("Custody recorded as {custody} by {actor}.", {
          custody: t("Warehouse custody"),
          actor: operator,
        }),
      ])
        await expect(history.getByText(sentence, { exact: true })).toBeVisible();
      await expect(
        history.getByText(
          t("Reason: {reason}", { reason: "Recipient did not answer the phone" }),
          { exact: true },
        ),
      ).toBeVisible();
      await expect(history.getByText(t("Delivery address") + ":")).toBeVisible();
      await expect(history.getByText(t("Delivery failed"), { exact: true })).toBeVisible();
      // The card heading appears once; no per-item "Recent activity" fallback.
      await expect(page.getByText(t("Recent activity"))).toHaveCount(0);
      const details = await page.locator("main").innerText();
      expect(details).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      );
      expect(details).not.toMatch(/[{}]|Minor|pricingVersion|pricingPlan/);
      await expect(
        page.getByText(actor("Fictional Operator", "Operations staff"), {
          exact: true,
        }).first(),
      ).toBeVisible();
      const viewport = await page.evaluate(() => ({
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflowing: Array.from(document.querySelectorAll("main *"))
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && (box.right > innerWidth + 1 || box.left < -1);
          })
          .slice(0, 10)
          .map((element) => ({
            tag: element.tagName,
            class: String(element.className).slice(0, 120),
            text: (element.textContent ?? "").slice(0, 40),
            left: Math.round(element.getBoundingClientRect().left),
            right: Math.round(element.getBoundingClientRect().right),
          })),
      }));
      expect(
        viewport.scrollWidth,
        JSON.stringify(viewport),
      ).toBeLessThanOrEqual(viewport.width);
      expect(viewport.overflowing, JSON.stringify(viewport)).toEqual([]);
    });
test("financial uncertainty prevents duplicate submission and exposes no infrastructure details", async ({
  page,
}) => {
  uncertain = true;
  await page.goto("/app/collections");
  await page
    .getByRole("button", { name: "Record cash remittance", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Record cash remittance",
    exact: true,
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "The result is uncertain.",
  );
  await expect(
    dialog.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  expect(writes).toHaveLength(1);
  await expect(page.locator("body")).not.toContainText(
    "private fixture infrastructure diagnostic",
  );
});
test("settlement preview is itemized and draft creation requires explicit confirmation", async ({
  page,
}) => {
  await page.goto("/app/settlements/new");
  const dialog = page.getByRole("dialog", {
    name: "Preview settlement",
    exact: true,
  });
  await dialog
    .getByLabel("Merchants", { exact: true })
    .click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await dialog
    .getByRole("button", { name: "Preview settlement", exact: true })
    .click();
  await expect(page.getByText("83.00 ILS", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
  await page
    .getByRole("button", { name: "Create settlement draft", exact: true })
    .click();
  const confirm = page.getByRole("dialog", {
    name: "Create settlement draft",
    exact: true,
  });
  await expect(confirm).toContainText(
    "This action creates a permanent financial audit record.",
  );
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toHaveLength(1);
});
test("actual merchant payout has its own confirmation, amount and payment reference", async ({
  page,
}) => {
  await page.goto(`/app/settlements/${settlementId}`);
  await page
    .getByRole("button", { name: "Record merchant payout", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Record merchant payout",
    exact: true,
  });
  await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue(
    "83.00",
  );
  await dialog
    .getByLabel("Payment reference", { exact: true })
    .fill("FICTIONAL-PAYMENT-RECEIPT");
  await dialog
    .getByLabel("Actual payment date", { exact: true })
    .fill("21/10/2026");
  await dialog
    .getByLabel("Time for Actual payment date", { exact: true })
    .fill("12:00 PM");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0]).toMatchObject({
    path: `/settlements/${settlementId}/payment`,
    body: {
      revision: 2,
      amount: "83.00",
      reference: "FICTIONAL-PAYMENT-RECEIPT",
      // OD-34: 12:00 PM Asia/Hebron (UTC+3 on 21 Oct) whatever the browser zone.
      paidAt: "2026-10-21T09:00:00.000Z",
    },
  });
  expect(writes[0].body.idempotencyKey).toEqual(expect.any(String));
});
test("loading, empty and unavailable operations stay distinct", async ({
  page,
}) => {
  delay = 800;
  empty = true;
  await page.goto("/app/parcels");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Loading operations..." })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByText("No parcels yet.", { exact: true }),
  ).toBeVisible();
  status = 503;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Operations are temporarily unavailable." })
      .first(),
  ).toBeVisible();
  await expect(page.getByText("No parcels yet.", { exact: true })).toHaveCount(
    0,
  );
});
for (const role of ["MERCHANT", "PLATFORM_ADMIN"])
  test(`${role} cannot open parcel operations or dispatch tenant reads`, async ({
    page,
  }) => {
    activeRole = role;
    await page.goto("/app/parcels");
    if (role === "MERCHANT")
      await expect(
        page.getByRole("heading", {
          name: "You don't have access to this page",
        }),
      ).toBeVisible();
    // OD-15: platform staff have no company workspace and land in the platform console.
    else await expect(page).toHaveURL(/\/platform$/, { timeout: 15_000 });
    await expect(
      page.getByRole("button", { name: "Create parcel", exact: true }),
    ).toHaveCount(0);
  });
for (const locale of ["en", "ar"] as const)
  for (const mobile of [false, true])
    test(`operations tables and forms render in ${locale} on ${mobile ? "mobile" : "desktop"}`, async ({
      page,
      context,
    }, testInfo) => {
      await context.addCookies([
        {
          name: "fleetora_locale",
          value: locale,
          url: "http://localhost:3100",
        },
      ]);
      await page.setViewportSize(
        mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      );
      const t = (key: Parameters<typeof translate>[1]) =>
        translate(locale, key);
      await page.goto("/app/parcels");
      await expect(
        page.getByText("FL-ISOLATED-UI", { exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.getByLabel(t("Drivers"), { exact: true })).toHaveAttribute("placeholder",
        locale === "ar" ? "اختر السائق" : "Choose driver",
      );
      await page
        .getByRole("button", { name: t("Create parcel"), exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: t("Create parcel"),
        exact: true,
      });
      await expect(
        dialog.getByLabel(t("Recipient name"), { exact: true }),
      ).toBeVisible();
      await expect(dialog.getByLabel(t("Merchants"), { exact: true })).toHaveAttribute("placeholder",
        locale === "ar" ? "اختر التاجر" : "Choose merchant",
      );
      await expect(dialog.getByLabel(t("Destination zone"), { exact: true })).toHaveAttribute("placeholder",
        locale === "ar" ? "اختر المنطقة" : "Choose zone",
      );
      await page.screenshot({
        path: testInfo.outputPath(
          `operations-${locale}-${mobile ? "mobile" : "desktop"}.png`,
        ),
        fullPage: true,
      });
      const viewport = await page.evaluate(() => ({
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflowing: Array.from(document.querySelectorAll("body *"))
          .filter(
            (element) =>
              element.getBoundingClientRect().right > innerWidth + 1 &&
              element.getBoundingClientRect().width > 0,
          )
          .slice(0, 14)
          .map((element) => ({
            tag: element.tagName,
            class: element.className,
            x: element.getBoundingClientRect().x,
            width: element.getBoundingClientRect().width,
            position: getComputedStyle(element).position,
          })),
      }));
      expect(
        viewport.scrollWidth,
        JSON.stringify(viewport),
      ).toBeLessThanOrEqual(viewport.width);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });

for (const locale of ["en", "ar"] as const) {
  test(`long parcel forms keep actions reachable and validate before writing in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 320, height: 568 });
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    await page.goto("/app/parcels");
    const trigger = page.getByRole("button", { name: t("Create parcel"), exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: t("Create parcel"), exact: true });
    const save = dialog.getByRole("button", { name: t("Save"), exact: true });
    const title = dialog.getByRole("heading", { name: t("Create parcel"), exact: true });
    const actionBounds = await save.boundingBox();
    const titleBounds = await title.boundingBox();
    if (!actionBounds || !titleBounds) throw new Error("Parcel dialog controls are not rendered");
    expect(actionBounds.y).toBeGreaterThan(titleBounds.y + titleBounds.height);
    expect(actionBounds.y + actionBounds.height).toBeLessThanOrEqual(568);
    await dialog.getByRole("textbox", { name: new RegExp(`^${t("Internal notes")}`) }).scrollIntoViewIfNeeded();
    const scrolledActions = await save.boundingBox();
    const scrolledTitle = await title.boundingBox();
    if (!scrolledActions || !scrolledTitle) throw new Error("Parcel dialog controls disappeared during scroll");
    expect(scrolledActions.y).toBeCloseTo(actionBounds.y, 0);
    expect(scrolledTitle.y).toBeCloseTo(titleBounds.y, 0);
    await expect(save).toBeDisabled();
    await expect(dialog.getByText(t("Wait for a current price quote before saving."), { exact: true })).toBeVisible();
    expect(writes).toHaveLength(0);
    await dialog.getByLabel(t("Merchants"), { exact: true }).press("Escape");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: t("Cancel"), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test("merchant balances refresh after an audited adjustment", async ({
  page,
}) => {
  await page.goto(`/app/merchants/${merchantId}`);
  const balances = page.getByRole("region", { name: /Outstanding balance/ });
  await expect(
    balances.getByText("83.00 ILS", { exact: true }).first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Record adjustment", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Record adjustment",
    exact: true,
  });
  await dialog.getByLabel("Adjustment amount", { exact: true }).fill("10.00");
  await dialog
    .getByLabel("Reason", { exact: true })
    .fill("Fictional audited correction");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    balances.getByText("93.00 ILS", { exact: true }).first(),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
});
test("settlement preview identifies each included parcel", async ({ page }) => {
  await page.goto("/app/settlements/new");
  const dialog = page.getByRole("dialog", {
    name: "Preview settlement",
    exact: true,
  });
  await dialog
    .getByLabel("Merchants", { exact: true })
    .click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await dialog
    .getByRole("button", { name: "Preview settlement", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: parcelId, exact: true }).first(),
  ).toHaveAttribute("href", `/app/parcels/${parcelId}`);
});
test("waived return fees display the effective zero charge", async ({
  page,
}) => {
  parcelOverride = {
    status: "RETURNED_TO_MERCHANT",
    custody: "MERCHANT",
    returnFee: "5.00",
    returnFeePolicy: "NONE",
  };
  returnedFixture = {
    id: "10000000-0000-4000-8000-000000000070",
    companyId,
    shipmentId: parcelId,
    status: "RETURNED_TO_MERCHANT",
    reason: "UNREACHABLE",
  };
  await page.goto(`/app/parcels/${parcelId}`);
  const panel = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Returns", exact: true }),
    });
  await expect(
    panel.getByText("No return charge", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("0.00 ILS", { exact: true })).toBeVisible();
});
test("custody form offers only backend-supported handoff targets", async ({
  page,
}) => {
  await page.goto(`/app/parcels/${parcelId}`);
  await page
    .getByRole("button", { name: "Record custody / location", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Record custody / location",
    exact: true,
  });
  await expect(
    dialog.getByRole("option", { name: "Merchant custody", exact: true }),
  ).toHaveCount(0);
});

test.describe("OD-29 finance dates in a non-Hebron browser time zone", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("collections, settlements and settlement detail display Asia/Hebron times", async ({ page }) => {
    // 10:00Z on 21 Oct 2026 is 13:00 in Hebron (UTC+3) and 03:00 in Los Angeles.
    for (const path of ["/app/collections", "/app/settlements", `/app/settlements/${settlementId}`]) {
      await page.goto(path);
      await expect(page.locator("time", { hasText: "21/10/2026, 1:00 PM" }).first()).toBeVisible();
      await expect(page.locator("time", { hasText: "3:00 AM" })).toHaveCount(0);
    }
  });
});

test.describe("shared DatePicker in operations", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("one date-range field filters parcels and keeps from/to in the URL", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-11-28T22:30:00Z"));
    await page.goto("/app/parcels");
    await page.getByText("Advanced filters", { exact: true }).click();
    const range = page.getByLabel("Date range", { exact: true });
    await range.click();
    await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
    await expect(range).toHaveValue("23/11/2026 – 29/11/2026");
    // OD-26: the parcel list applies the range on selection.
    await expect(page).toHaveURL(/from=2026-11-23/);
    await expect(page).toHaveURL(/to=2026-11-29/);
    await page.reload();
    await expect(page.getByLabel("Date range", { exact: true })).toHaveValue("23/11/2026 – 29/11/2026");
  });
});
