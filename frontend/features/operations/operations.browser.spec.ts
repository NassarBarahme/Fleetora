import { chooseSelect } from "@/tests/select-option";
import { createServer, type Server } from "node:http";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { translate } from "@/lib/i18n";
import { typeWithoutNavigation } from "@/tests/focus-retention";
import { localityFixture } from "@/tests/fixtures/localities";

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
/** OD-156: the backend's deliveryRequiresCollection and a stable 409 code for writes. */
let deliveryRequiresCollection = false;
let writeConflictCode: string | null = null;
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
/** Admin view of backend rowActions for the statuses these fixtures use. */
function detailActions(status: string, custody: string) {
  const none = { transitions: [] as string[], assign: false, startReturn: false, advanceReturn: false };
  if (status === "CREATED") return { ...none, transitions: ["RECEIVED_FROM_MERCHANT", "CANCELLED"] };
  if (status === "AT_WAREHOUSE") return { ...none, assign: custody !== "DRIVER", startReturn: true };
  if (status === "OUT_FOR_DELIVERY") return { ...none, transitions: ["DELIVERED", "FAILED_DELIVERY"], startReturn: true };
  if (status === "RETURN_IN_PROGRESS" || status === "RETURNED_TO_WAREHOUSE") return { ...none, advanceReturn: true };
  return none;
}
let writeValidationMessages: string[] | string | null = null;
let writes: { path: string; body: Record<string, unknown> }[];
let headquartersReads: string[] = [];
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
    // OD-105 locality reference reads (search, nearest, stored-label match).
    const locality = localityFixture(new URL(req.url ?? "/", "http://fixture.invalid"));
    if (locality !== undefined) return res.end(JSON.stringify({ success: true, data: locality }));
    if (req.url === "/companies/me/headquarters" && req.method === "GET") {
      headquartersReads.push(activeRole);
      // OD-38: the real backend lets every company staff role read its own HQ.
      if (!["COMPANY_ADMIN", "ACCOUNTANT", "OPERATIONS", "WAREHOUSE"].includes(activeRole)) { res.statusCode = 403; return res.end("{}"); }
      return res.end(JSON.stringify({ success: true, data: { companyId, headquarters: { latitude: 31.9038, longitude: 35.2034, address: null, locality: "Ramallah", street: null, landmark: null, revision: 1, updatedAt: timestamp } } }));
    }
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
      if (writeConflictCode) return res.writeHead(409).end(JSON.stringify({ success: false, statusCode: 409, code: writeConflictCode, message: "fixture conflict" }));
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
        worker: parcelOverride.workerId === null ? null : {
          id: driverId,
          fullName: "Fictional Driver",
          phone: "+000000003",
          status: "ACTIVE",
        },
        actions: ((actions) => ({
          ...actions,
          // OD-156: the server offers DELIVERED only to a Company Admin when the collection is due.
          transitions: actions.transitions.filter((target) => !(deliveryRequiresCollection && activeRole !== "COMPANY_ADMIN" && target === "DELIVERED")),
        }))(detailActions(String(parcelOverride.status ?? parcel.status), String(parcelOverride.custody ?? parcel.custody))),
        deliveryRequiresCollection,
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
            ? [{ ...merchant, listStatus: "ACTIVE", actions: { edit: activeRole === "COMPANY_ADMIN", inviteOwner: false } }]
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
  deliveryRequiresCollection = false;
  writeConflictCode = null;
  returnedFixture = null;
  activeRole = "COMPANY_ADMIN";
  headquartersReads = [];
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

test("OD-14 Operations sees merchant profiles without commercial or financial controls", async ({ page }) => {
  activeRole = 'OPERATIONS';
  await page.goto('/app/merchants');
  await expect(page.getByRole('link', { name: 'Merchants', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create merchant', exact: true })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: /delivery fee/i })).toHaveCount(0);
  await page.getByRole('link', { name: merchant.name, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Business profile', exact: true })).toBeVisible();
  for (const title of ['Commercial terms', 'Balance', 'Merchant statement', 'Merchant app access']) await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit merchant', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Merchant settlements', exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

async function fillParcel(form: Locator, page: Page, values: { name?: string; phone?: string } = {}) {
  await form.getByLabel("Recipient name", { exact: true }).fill(values.name ?? "Fixture recipient");
  await form.getByLabel("Recipient phone", { exact: true }).fill(values.phone ?? "0591234567");
  await form.getByRole("combobox", { name: "City or town", exact: true }).click();
  await page.getByRole("option", { name: /^Ramallah/ }).first().click();
  await form.getByRole("textbox", { name: /^Area or street/ }).fill("Al-Masyoun");
  await form.getByLabel("Parcel description", { exact: true }).fill("Fixture goods");
}
test("OD-36 parcel creation is a full page with sections and submits structured address parts", async ({
  page,
}) => {
  await page.goto("/app/parcels");
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  // The first visit compiles the new route in the development server.
  await expect(page).toHaveURL(/\/app\/parcels\/new$/, { timeout: 30_000 });
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb", exact: true });
  await expect(crumbs.getByRole("link", { name: "Parcels", exact: true })).toHaveAttribute("href", "/app/parcels");
  await expect(crumbs.getByText("New parcel", { exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const form = page.locator("form");
  for (const section of ["Merchant", "Recipient", "Address", "Parcel", "Money", "Schedule", "Reference and notes"])
    await expect(form.getByRole("group", { name: section, exact: true })).toBeVisible();
  await form.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await fillParcel(form, page, { name: "Fictional UI recipient" });
  await form.getByLabel("Nearby landmark").fill("Opposite the municipality");
  await form.getByRole("textbox", { name: /^Customer notes/ }).fill("Call on arrival");
  await expect(form.getByLabel("Delivery address", { exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Latitude", { exact: true })).toBeHidden();
  await form.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await expect(form.getByText("Currency: ₪", { exact: true })).toBeVisible();
  const quote = page.getByRole("region", { name: "Price summary" });
  await expect(quote).toContainText("15.00");
  await expect(quote).toContainText("150.00");
  await expect(quote).toContainText("135.00");
  expect(quotes.at(-1)).toMatchObject({ merchantId, zoneId: pricingZone.id, finalCustomerAmount: "150.00" });
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    path: "/parcels",
    body: {
      merchantId,
      recipientName: "Fictional UI recipient",
      recipientPhone: "+970591234567",
      customerNotes: "Call on arrival",
      destinationLocality: "Ramallah",
      destinationArea: "Al-Masyoun",
      destinationLandmark: "Opposite the municipality",
      zoneId: pricingZone.id,
      finalCustomerAmount: "150.00",
      pricingVersion: "d".repeat(64),
      collectionMode: "COD",
      pieces: 1,
    },
  });
  expect(writes[0].body).not.toHaveProperty("destination");
  expect(writes[0].body).not.toHaveProperty("companyId");
  expect(writes[0].body).not.toHaveProperty("codAmount");
});
for (const locale of ["en", "ar"] as const) {
  test(`OD-39 staff address requires the town only; area and landmark are optional (${locale})`, async ({ page }) => {
    const copy = {
      en: { town: "City or town", area: "Area or street", landmark: "Nearby landmark", optional: "(Optional)", hint: "A landmark helps the driver find addresses without street names." },
      ar: { town: "المدينة أو البلدة", area: "المنطقة أو الشارع", landmark: "معلم قريب", optional: "(اختياري)", hint: "المعلم القريب يساعد السائق في الوصول إلى العناوين التي لا تحمل أسماء شوارع." },
    }[locale];
    await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.goto("/app/parcels/new");
    const form = page.locator("form");
    await expect(form.getByRole("combobox", { name: copy.town, exact: true })).toBeVisible();
    await expect(form.locator("label", { hasText: copy.town })).not.toContainText(copy.optional);
    const area = form.getByRole("textbox", { name: new RegExp(`^${copy.area}`) });
    await expect(area).not.toHaveAttribute("required");
    await expect(form.locator("label", { hasText: copy.area })).toContainText(copy.optional);
    const landmark = form.getByRole("textbox", { name: new RegExp(`^${copy.landmark}`) });
    await expect(landmark).not.toHaveAttribute("required");
    await expect(landmark).toHaveAccessibleDescription(copy.hint);
  });
}
test("OD-39 a parcel saves with town and landmark but no area or street", async ({ page }) => {
  await page.goto("/app/parcels/new");
  const form = page.locator("form");
  await form.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await form.getByLabel("Recipient name", { exact: true }).fill("Fictional camp recipient");
  await form.getByLabel("Recipient phone", { exact: true }).fill("0591234567");
  await form.getByLabel("Parcel description", { exact: true }).fill("Fixture goods");
  await form.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await expect(page.getByRole("region", { name: "Price summary" })).toContainText("135.00");
  // Without a town the browser blocks the submit and nothing is written.
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  expect(writes).toHaveLength(0);
  await form.getByRole("combobox", { name: "City or town", exact: true }).click();
  await page.getByRole("option", { name: /^Ramallah/ }).first().click();
  await form.getByRole("textbox", { name: /^Nearby landmark/ }).fill("Next to the camp school");
  await page.getByRole("button", { name: "Create parcel", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({ destinationLocality: "Ramallah", destinationArea: null, destinationLandmark: "Next to the camp school" });
  expect(writes[0].body).not.toHaveProperty("destination");
});
for (const role of ["COMPANY_ADMIN", "OPERATIONS"] as const) {
  test(`OD-105 a town outside every delivery zone says how to fix it, with a Pricing link for admins only (${role})`, async ({ page }) => {
    activeRole = role;
    writeValidationMessages = "OUTSIDE_DELIVERY_AREA: the destination is outside the delivery area";
    await page.goto("/app/parcels/new");
    const form = page.locator("form");
    await form.getByLabel("Merchants", { exact: true }).click();
    await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
    await fillParcel(form, page);
    await form.getByLabel("Destination zone", { exact: true }).click();
    await page.getByRole("option", { name: /Fixture zone/ }).click();
    await form.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
    await expect(page.getByRole("region", { name: "Price summary" })).toContainText("135.00");
    await page.getByRole("button", { name: "Create parcel", exact: true }).click();
    const alert = form.getByRole("alert").filter({ hasText: "This town isn't in any delivery zone" });
    await expect(alert).toBeVisible();
    await expect(page).toHaveURL(/\/app\/parcels\/new$/);
    expect(writes).toHaveLength(1);
    await expect(alert).not.toContainText("OUTSIDE_DELIVERY_AREA");
    const link = alert.getByRole("link", { name: "link it in Pricing", exact: true });
    if (role === "COMPANY_ADMIN") {
      await expect(alert).toHaveText("This town isn't in any delivery zone — link it in Pricing");
      await expect(link).toHaveAttribute("href", "/app/pricing");
    } else {
      await expect(alert).toHaveText("This town isn't in any delivery zone — ask a company administrator to link it in Pricing.");
      await expect(link).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Switch language to Arabic" }).click();
    const arabic = form.getByRole("alert").filter({ hasText: "هذه البلدة ليست ضمن أي منطقة توصيل" });
    if (role === "COMPANY_ADMIN") {
      await expect(arabic).toHaveText("هذه البلدة ليست ضمن أي منطقة توصيل — اربطها من صفحة التسعير");
      await expect(arabic.getByRole("link", { name: "اربطها من صفحة التسعير", exact: true })).toHaveAttribute("href", "/app/pricing");
    } else {
      await expect(arabic).toHaveText("هذه البلدة ليست ضمن أي منطقة توصيل — اطلب من مدير الشركة ربطها من صفحة التسعير.");
      await expect(arabic.getByRole("link")).toHaveCount(0);
    }
  });
}
test("OD-38 an Operations user's parcel map reads company HQ to frame it, without placing a pin", async ({ page }) => {
  activeRole = "OPERATIONS";
  await page.goto("/app/parcels/new");
  await expect(page.getByTestId("hq-map")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => headquartersReads).toContain("OPERATIONS");
  await expect(page.getByTestId("parcel-nearest")).toHaveText("Move the map to place the pin");
  await expect(page.locator('input[name="latitude"]')).toHaveValue("");
});
test("parcel quote survives duplicate change after choosing amount before merchant and zone", async ({ page }) => {
  await page.goto("/app/parcels/new");
  const form = page.locator("form");
  const save = page.getByRole("button", { name: "Create parcel", exact: true });
  await expect(save).toBeDisabled();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await form.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await form.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await form.getByLabel("Final amount to collect", { exact: true }).dispatchEvent("change");
  await expect(page.getByRole("region", { name: "Price summary" })).toContainText("135.00");
  await expect(save).toBeEnabled();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("160.00");
  await expect(save).toBeDisabled();
  await expect.poll(() => quotes.at(-1)?.finalCustomerAmount).toBe("160.00");
  await expect(page.getByRole("region", { name: "Price summary" })).toContainText("160.00");
  expect(writes).toHaveLength(0);
});
async function openQuotedParcel(page: Page) {
  await page.goto("/app/parcels/new");
  const form = page.locator("form");
  await form.getByLabel("Merchants", { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("150.00");
  await form.getByLabel("Destination zone", { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  return form;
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
  const form = await openQuotedParcel(page);
  const save = page.getByRole("button", { name: "Create parcel", exact: true });
  await expect(form.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  fail = false;
  await form.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(save).toBeEnabled();
  await form.getByLabel("Final amount to collect", { exact: true }).fill("160.00");
  await page.waitForRequest(request => request.url().endsWith("/api/read") && request.postDataJSON()?.operation?.finalCustomerAmount === "160.00");
  await form.getByLabel("Final amount to collect", { exact: true }).fill("170.00");
  const quote = page.getByRole("region", { name: "Price summary" });
  await expect(quote).toContainText("170.00");
  await expect(quote).not.toContainText("160.00");
  await expect(form.locator('[name="pricingVersion"]')).not.toHaveValue("");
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
  const form = await openQuotedParcel(page);
  const save = page.getByRole("button", { name: "Create parcel", exact: true });
  await expect.poll(() => held).toBe(true);
  await page.clock.fastForward(10_000);
  await expect(form.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  const retried = page.waitForResponse(response => response.url().endsWith("/api/read") && response.request().postDataJSON()?.operation?.kind === "quote");
  await form.getByRole("button", { name: "Retry", exact: true }).click();
  await retried;
  await expect(save).toBeEnabled();
});

test("parcel recipient and alternate phones validate locally before saving", async ({ page }) => {
  const form = await openQuotedParcel(page);
  const save = page.getByRole("button", { name: "Create parcel", exact: true });
  await fillParcel(form, page, { phone: "+000000009" });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(form.getByLabel("Recipient phone", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect(writes).toHaveLength(0);
  await form.getByLabel("Recipient phone", { exact: true }).fill("0591234567");
  await form.getByRole("textbox", { name: /^Secondary phone/ }).fill("+000000000");
  await save.click();
  await expect(form.getByRole("textbox", { name: /^Secondary phone/ })).toHaveAttribute("aria-invalid", "true");
  expect(writes).toHaveLength(0);
  await form.getByRole("textbox", { name: /^Secondary phone/ }).fill("0521234567");
  await save.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body).toMatchObject({ recipientPhone: "+970591234567", secondaryPhone: "+972521234567" });
});

test("parcel refreshed quote clears a rejected pricing version and permits a clean retry", async ({ page }) => {
  const form = await openQuotedParcel(page);
  await fillParcel(form, page);
  const save = page.getByRole("button", { name: "Create parcel", exact: true });
  await expect(save).toBeEnabled();
  writeValidationMessages = ["pricingVersion must match the current quote"];
  await save.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect.poll(() => quotes.length).toBe(2);
  await expect(save).toBeEnabled();
  await expect(page.getByText("Wait for a current price quote before saving.", { exact: true })).toHaveCount(0);
  writeValidationMessages = null;
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
  expect(writes).toHaveLength(2);
  expect(writes[1].body.pricingVersion).toBe("d".repeat(64));
});

test("Create and add another keeps the merchant and starts a clean form", async ({ page }) => {
  const form = await openQuotedParcel(page);
  await fillParcel(form, page, { name: "First recipient" });
  await page.getByRole("button", { name: "Create and add another", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Parcel created. Add the next one." })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/parcels\/new$/);
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toMatchObject({ recipientName: "First recipient", merchantId });
  await expect(page.getByRole("link", { name: "View parcel", exact: true })).toHaveAttribute("href", `/app/parcels/${parcelId}`);
  await expect(page.locator('form input[name="merchantId"]')).toHaveValue(merchantId);
  await expect(page.getByLabel("Recipient name", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Final amount to collect", { exact: true })).toHaveValue("");
});

test("unsaved parcel form asks before leaving and stays on Keep editing", async ({ page }) => {
  await page.goto("/app/parcels/new");
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await page.getByLabel("Recipient name", { exact: true }).fill("Unsaved recipient");
  await cancel.click();
  const confirm = page.getByRole("dialog", { name: "Discard unsaved changes?", exact: true });
  await confirm.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/parcels\/new$/);
  await expect(page.getByLabel("Recipient name", { exact: true })).toHaveValue("Unsaved recipient");
  await page.getByRole("navigation", { name: "Breadcrumb", exact: true }).getByRole("link", { name: "Parcels", exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/parcels$/);
  expect(writes).toHaveLength(0);
});

for (const locale of ["en", "ar"] as const) test(`parcel backend validation identifies the fields in ${locale}`, async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.goto("/app/parcels/new");
  const form = page.locator("form");
  await form.getByLabel(t("Merchants"), { exact: true }).click();
  await page.getByRole("option", { name: /Fictional Parcel Merchant/ }).click();
  await form.getByLabel(t("Final amount to collect"), { exact: true }).fill("150.00");
  await form.getByLabel(t("Destination zone"), { exact: true }).click();
  await page.getByRole("option", { name: /Fixture zone/ }).click();
  await form.getByLabel(t("Recipient name"), { exact: true }).fill("Fixture recipient");
  await form.getByLabel(t("Recipient phone"), { exact: true }).fill("0591234567");
  await form.getByRole("combobox", { name: t("parcelPage.locality"), exact: true }).click();
  await page.getByRole("option", { name: locale === "ar" ? /^رام الله/ : /^Ramallah/ }).first().click();
  await form.getByRole("textbox", { name: new RegExp(`^${t("parcelPage.area")}`) }).fill("Fixture area");
  await form.getByLabel(t("Parcel description"), { exact: true }).fill("Fixture goods");
  const save = page.getByRole("button", { name: t("parcelPage.create"), exact: true });
  await expect(save).toBeEnabled();
  writeValidationMessages = ["recipientPhone private diagnostic", "pieces must be positive", "pricingVersion must be longer"];
  await save.click();
  await expect(form.getByLabel(t("Recipient phone"), { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(form.getByText(t("Enter a valid Palestinian or Israeli mobile number."), { exact: true })).toBeVisible();
  await expect(form.getByText(t("Enter a whole number of pieces from 1 to 1000."), { exact: true })).toBeVisible();
  await expect.poll(() => quotes.length).toBe(2);
  await expect(save).toBeEnabled();
  await expect(page.getByText(t("Wait for a current price quote before saving."), { exact: true })).toHaveCount(0);
  await expect(form.getByText(t("Enter a valid Palestinian or Israeli mobile number."), { exact: true })).toBeVisible();
  await expect(form.getByText(t("Enter a whole number of pieces from 1 to 1000."), { exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("private diagnostic");
});
test("Other return reason requires explanation before sending", async ({
  page,
}) => {
  await page.goto(`/app/parcels/${parcelId}`);
  await menuAction(page, "Initiate return");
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
  await expect(page.getByRole("heading", { level: 2, name: /FL-ISOLATED-UI/ })).toBeVisible();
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
    // Business merchants use the UI-00 list page with its own search field.
    await typeWithoutNavigation(page, page.locator(resource === "merchants" ? "#merchant-search" : "#operation-search"));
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
  await page.goto("/app/parcels/new");
  for (const [label, text] of [["Merchants", undefined], ["Destination zone", undefined], ["City or town", "رام"]] as const) {
    const input = page.locator("form").getByRole("combobox", { name: label, exact: true });
    await typeWithoutNavigation(page, input, text); await expect(page.getByRole("option")).not.toHaveCount(0); await input.press("Escape");
  }
});
test("UX-01 assignment and receiving warehouse searches keep focus", async ({ page }) => {
  parcelOverride = { status: "AT_WAREHOUSE", custody: "WAREHOUSE" };
  await page.goto(`/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "Assign driver", exact: true }).click();
  const driver = page.getByRole("dialog").getByRole("combobox", { name: "Drivers", exact: true });
  await expect(driver).toBeEnabled(); await typeWithoutNavigation(page, driver); await driver.press("Escape");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  parcelOverride = { status: "CREATED", custody: "MERCHANT" };
  await page.reload();
  await page.getByRole("button", { name: "Receive from merchant", exact: true }).click();
  await typeWithoutNavigation(page, page.getByRole("dialog").getByRole("combobox", { name: "Receiving warehouse", exact: true }));
});
test("UX-01 editing a parcel keeps the selected merchant while searching", async ({ page }) => {
  parcelOverride = { status: "CREATED", custody: "MERCHANT", pricingMode: "FINAL_INCLUSIVE", deliveryZoneId: pricingZone.id };
  await page.goto(`/app/parcels/${parcelId}`);
  await menuAction(page, "Edit parcel");
  // The first visit compiles the edit route in the development server.
  await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}/edit$`), { timeout: 30_000 });
  // Measure typing on a settled page load, not during the client-side transition.
  await page.goto(`/app/parcels/${parcelId}/edit`);
  const form = page.locator("form");
  for (const label of ["Merchants", "Destination zone"]) {
    const input = form.getByRole("combobox", { name: label, exact: true });
    await expect(input).toBeEnabled();
    await typeWithoutNavigation(page, input);
    await input.press("Escape");
  }
  await expect(form.locator('input[name="merchantId"]')).toHaveValue(merchantId);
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
  await page.goto(`/app/parcels/${parcelId}/edit`);
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb", exact: true });
  await expect(crumbs.getByRole("link", { name: "FL-ISOLATED-UI", exact: true })).toHaveAttribute("href", `/app/parcels/${parcelId}`);
  const form = page.locator("form");
  await expect(form.locator('input[name="merchantId"]')).toHaveValue(merchantId);
  await expect(form.getByLabel("Final amount to collect", { exact: true })).toHaveValue("100.00");
  await expect(form.getByRole("combobox", { name: "Destination zone", exact: true })).toHaveValue(pricingZone.name);
  await expect(form.locator('input[name="zoneId"]')).toHaveValue(pricingZone.id);
  // A parcel saved before OD-36 keeps its free-text address as the area to edit.
  await expect(form.getByRole("textbox", { name: /^Area or street/ })).toHaveValue("Fictional destination");
  await expect(page.getByRole("region", { name: "Price summary" })).toContainText("100.00");
  await expect(page.getByRole("button", { name: "Save changes", exact: true })).toBeEnabled();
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
  await menuAction(page, "Initiate return");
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
      await expect(page).toHaveURL(/\/app\/parcels\/new$/, { timeout: 30_000 });
      const dialog = page.locator("form");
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
    });

for (const locale of ["en", "ar"] as const) {
  test(`long parcel form page keeps actions reachable and validates before writing in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 320, height: 568 });
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    await page.goto("/app/parcels/new");
    const save = page.getByRole("button", { name: t("parcelPage.create"), exact: true });
    await expect(save).toBeInViewport();
    await page.getByRole("textbox", { name: new RegExp(`^${t("Internal notes")}`) }).scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await expect(save).toBeDisabled();
    await expect(page.getByText(t("Wait for a current price quote before saving."), { exact: true })).toBeVisible();
    expect(writes).toHaveLength(0);
    await page.getByRole("button", { name: t("Cancel"), exact: true }).click();
    await expect(page).toHaveURL(/\/app\/parcels$/);
  });
}

test("merchant balances refresh after an audited adjustment", async ({
  page,
}) => {
  await page.goto(`/app/merchants/${merchantId}?tab=finance`);
  const balances = page.getByRole("region", { name: /Outstanding balance/ });
  await expect(
    balances.getByText("83 ₪", { exact: true }).first(),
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
    balances.getByText("93 ₪", { exact: true }).first(),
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
  await menuAction(page, "Record custody / location");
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

async function menuAction(page: Page, name: string) {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test.describe("OD-37 parcel details", () => {
  test("one primary action per status, the rest in More actions, none when closed", async ({ page }) => {
    await page.goto(`/app/parcels/${parcelId}`);
    const header = page.locator("main");
    await expect(header.getByRole("button", { name: "Record attempt", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Change status", "Record custody / location", "Initiate return"]);
    await page.keyboard.press("Escape");
    parcelOverride = { status: "CREATED", custody: "MERCHANT" };
    await page.reload();
    await expect(page.getByRole("button", { name: "Receive from merchant", exact: true })).toBeVisible();
    parcelOverride = { status: "DELIVERED", custody: "COMPANY" };
    await page.reload();
    await expect(page.getByRole("heading", { level: 2, name: /FL-ISOLATED-UI/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "More actions", exact: true })).toHaveCount(0);
    for (const name of ["Record attempt", "Receive from merchant", "Change status"])
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    expect(writes).toHaveLength(0);
  });
  test("breadcrumb, stepper, merchant link and plain-language location labels", async ({ page }) => {
    await page.goto(`/app/parcels/${parcelId}`);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb", exact: true });
    await expect(crumbs.getByRole("link", { name: "Parcels", exact: true })).toHaveAttribute("href", "/app/parcels");
    await expect(page.getByRole("link", { name: "Back", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Fictional Parcel Merchant", exact: true })).toHaveAttribute("href", `/app/merchants/${merchantId}`);
    const steps = page.getByRole("list", { name: "Parcel progress", exact: true }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");
    await expect(steps.nth(1)).toContainText("Delivery");
    await expect(steps.nth(0)).toContainText("Completed");
    await expect(page.getByRole("heading", { name: "Where the parcel is now", exact: true })).toBeVisible();
    await expect(page.getByText("Based on", { exact: true })).toBeVisible();
    await expect(page.getByText("Last known operational location", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Location source", { exact: true })).toHaveCount(0);
  });
  test("recipient contact and map links, and an unassigned driver can be assigned", async ({ page }) => {
    parcelOverride = { status: "AT_WAREHOUSE", custody: "WAREHOUSE", workerId: null, recipientPhone: "+970591234567", latitude: 31.9038, longitude: 35.2034, destinationLocality: "Ramallah", destinationArea: "Al-Masyoun", destinationLandmark: "Opposite the municipality" };
    await page.goto(`/app/parcels/${parcelId}`);
    await expect(page.getByRole("link", { name: "Call recipient +970591234567", exact: true })).toHaveAttribute("href", "tel:+970591234567");
    await expect(page.getByRole("link", { name: "Message recipient on WhatsApp +970591234567", exact: true })).toHaveAttribute("href", "https://wa.me/970591234567");
    await expect(page.getByRole("link", { name: "Open in Google Maps", exact: true })).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=31.9038%2C35.2034");
    await expect(page.getByText("Opposite the municipality", { exact: true })).toBeVisible();
    await expect(page.getByText("Not assigned yet", { exact: true })).toBeVisible();
    // Assign driver is the primary action here, so the driver card does not repeat it.
    await expect(page.getByRole("button", { name: "Assign driver", exact: true })).toHaveCount(1);
    await page.getByRole("button", { name: "Assign driver", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Assign parcel", exact: true })).toBeVisible();
  });
  test("Continue return opens the pending return action directly", async ({ page }) => {
    parcelOverride = { status: "RETURN_IN_PROGRESS", custody: "DRIVER" };
    returnedFixture = { id: "10000000-0000-4000-8000-000000000070", companyId, shipmentId: parcelId, status: "RETURN_IN_PROGRESS", reason: "UNREACHABLE" };
    await page.goto(`/app/parcels/${parcelId}?continueReturn=1`);
    const dialog = page.getByRole("dialog", { name: "Confirm warehouse receipt", exact: true });
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/app/parcels/${parcelId}$`));
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => writes.at(-1)?.path).toBe(`/returns/${returnedFixture?.id}/transition`);
    expect(writes.at(-1)?.body).toMatchObject({ status: "RETURNED_TO_WAREHOUSE", revision: 1 });
  });
  for (const locale of ["en", "ar"] as const)
    test(`form and details fit 390px without horizontal overflow in ${locale}`, async ({ page, context }) => {
      await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.setViewportSize({ width: 390, height: 844 });
      parcelOverride = { recipientPhone: "+970591234567", latitude: 31.9038, longitude: 35.2034 };
      for (const path of ["/app/parcels/new", `/app/parcels/${parcelId}`]) {
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
        await expect(page.getByRole("navigation", { name: translate(locale, "parcelPage.breadcrumb"), exact: true })).toBeVisible();
        const width = await page.evaluate(() => ({ inner: innerWidth, scroll: document.documentElement.scrollWidth }));
        expect(width.scroll, path).toBeLessThanOrEqual(width.inner);
      }
    });
});

test.describe("OD-156 staff COD delivery", () => {
  for (const locale of ["en", "ar"] as const) {
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    const open = async (page: Page) => {
      await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/app/parcels/${parcelId}`);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    };
    const noOverflow = async (page: Page) =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    test(`Company Admin confirms delivery with the server amount, a method and one reused request key in ${locale} at 390px`, async ({ page }) => {
      deliveryRequiresCollection = true;
      await open(page);
      await page.getByRole("button", { name: t("Confirm delivery and record collection"), exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: t("Confirm delivery and record collection"), exact: true })).toBeVisible();
      await expect(dialog.getByText(t("Record the full amount the customer paid. Partial payments aren't accepted."), { exact: true })).toBeVisible();
      // The amount is shown, never typed: there is no amount input to edit.
      await expect(dialog.getByText(t("Amount to collect"), { exact: true })).toBeVisible();
      await expect(dialog).toContainText("100");
      await expect(dialog.getByRole("textbox", { name: new RegExp(t("Amount")) })).toHaveCount(0);
      await chooseSelect(dialog.getByLabel(t("Payment method"), { exact: true }), "BANK_TRANSFER");
      await dialog.getByLabel(new RegExp(`^${t("Note")}`)).fill("Paid by transfer at the door");
      await noOverflow(page);
      writeConflictCode = "AMOUNT_MISMATCH";
      await dialog.getByRole("button", { name: t("Save"), exact: true }).click();
      await expect(dialog.getByText(t("The amount to collect has changed. Refresh the parcel and try again."), { exact: true })).toBeVisible();
      writeConflictCode = null;
      await dialog.getByRole("button", { name: t("Save"), exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: t("Saved successfully.") })).toBeVisible();
      expect(writes).toHaveLength(2);
      for (const write of writes)
        expect(write).toMatchObject({
          path: `/parcels/${parcelId}/transition`,
          body: { status: "DELIVERED", amount: "100.00", currency: "ILS", method: "BANK_TRANSFER", note: "Paid by transfer at the door" },
        });
      expect(writes[0].body.idempotencyKey).toMatch(/^[a-zA-Z0-9_-]{16,100}$/);
      expect(writes[1].body.idempotencyKey).toBe(writes[0].body.idempotencyKey);
    });
    for (const [code, message] of [
      ["COLLECTION_EXISTS", "A collection is already recorded for this parcel. Refresh the parcel."],
      ["IDEMPOTENCY_KEY_REUSED", "This request was already sent with different details. Close the dialog and start again."],
      ["COD_REQUIRED", "This delivery needs the collection recorded by the company admin. Open the parcel to confirm delivery and record the collection."],
    ] as const)
      test(`${code} is named in the delivery dialog in ${locale} at 390px`, async ({ page }) => {
        deliveryRequiresCollection = true;
        writeConflictCode = code;
        await open(page);
        await page.getByRole("button", { name: t("Confirm delivery and record collection"), exact: true }).click();
        await page.getByRole("dialog").getByRole("button", { name: t("Save"), exact: true }).click();
        await expect(page.getByRole("dialog").getByText(t(message), { exact: true })).toBeVisible();
        await noOverflow(page);
      });
    test(`Operations sees why delivery waits and can only record a failed attempt in ${locale} at 390px`, async ({ page }) => {
      deliveryRequiresCollection = true;
      activeRole = "OPERATIONS";
      await open(page);
      await expect(page.getByText(t("Delivery requires the company admin to record the collection."), { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: t("Confirm delivery and record collection"), exact: true })).toHaveCount(0);
      await noOverflow(page);
      await page.getByRole("button", { name: t("Record attempt"), exact: true }).click();
      await page.getByRole("dialog").getByLabel(t("Attempt outcome"), { exact: true }).click();
      await expect(page.getByRole("option")).toHaveText([t("Failed attempt")]);
      expect(writes).toHaveLength(0);
    });
  }
  test("Arabic dialog title and hint use the approved wording", async ({ page, context }) => {
    deliveryRequiresCollection = true;
    await context.addCookies([{ name: "fleetora_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto(`/app/parcels/${parcelId}`);
    await page.getByRole("button", { name: "تأكيد التسليم وتحصيل المبلغ", exact: true }).click();
    await expect(page.getByRole("dialog").getByText("سجّل المبلغ كاملًا الذي دفعه العميل؛ لا يُقبل الدفع الجزئي", { exact: true })).toBeVisible();
  });
});
