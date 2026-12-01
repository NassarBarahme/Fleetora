import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { operationsForSession } from "./operations.server";
import { parseData } from "./operations-contract";
import {
  PARCEL_LIST_STATUSES,
  bulkFailureReason,
  countsQuery,
  listQuery,
  parcelListHref,
  readParcelListFilters,
} from "./parcels-list";
import { displayCod } from "./money";
import { PARCEL_STATUS_GROUPS, activeStatusGroup, groupCount, groupNeedsAttention, toggleGroupStatus } from "./parcel-stage-groups";
import { formatRelativeAge } from "@/lib/date-time";
import { isReadRequest } from "@/lib/api/read-contract";

const company = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const parcelA = "10000000-0000-4000-8000-0000000000a1";
const parcelB = "10000000-0000-4000-8000-0000000000b2";
const driverId = "10000000-0000-4000-8000-0000000000d1";
const scope = { userId, companyId: company };
const jar = {
  get: (key: string) => (key.includes("access") ? { value: "fixture-access" } : undefined),
  set() {},
  delete() {},
};
const listRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, companyId: company, trackingNumber: "1234567897", destination: "Fictional street", city: "Fictional city",
  status: "AT_WAREHOUSE", revision: 3, currency: "ILS", codAmount: "45.00", deliveryFee: "0.00", returnFee: "0.00",
  serviceFee: "0.00", expectedCustomerTotal: "45.00", collectionRequired: true, merchantName: "Fictional Merchant",
  driverName: null, createdAt: "2026-11-27T10:00:00Z",
  actions: { transitions: [], assign: true, startReturn: true, advanceReturn: false }, ...extra,
});
let backend: Server;
let oldApi: string | undefined;
let requests: { path: string; search: string; method: string; context?: string; body: unknown }[];
let response: Record<string, unknown>;
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  backend = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    const context = req.headers["x-fleetora-company-context"];
    requests.push({ path: url.pathname, search: url.search, method: req.method ?? "", context: typeof context === "string" ? context : undefined, body: body ? JSON.parse(body) : null });
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Fixture", email: null, role: "COMPANY_ADMIN", orgId: company, company: { id: company, name: "Fixture company", currency: "ILS" } } }));
    return res.end(JSON.stringify({ success: true, data: { companyId: company, ...response } }));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("Fixture address unavailable");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = oldApi;
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(() => {
  requests = [];
  response = {};
});

test("OD-26 URL filters keep reachable statuses only, valid sorts and a positive page", () => {
  const filters = readParcelListFilters(new URLSearchParams("statuses=AT_WAREHOUSE,ON_HOLD,bogus,DELIVERED&sort=status&direction=asc&page=3&merchantId=x&city=Nablus"));
  expect(filters).toMatchObject({ statuses: ["AT_WAREHOUSE", "DELIVERED"], sort: "status", direction: "asc", page: 3, city: "Nablus", merchantId: "x" });
  expect(readParcelListFilters(new URLSearchParams("sort=password&direction=up&page=-2"))).toMatchObject({ sort: "createdAt", direction: "desc", page: 1, statuses: [] });
  // Legacy statuses never appear in the filter choices, but every reachable status is grouped exactly once.
  expect(PARCEL_LIST_STATUSES).not.toContain("ON_HOLD");
  expect(PARCEL_STATUS_GROUPS.flatMap((group) => group.statuses).sort()).toEqual([...PARCEL_LIST_STATUSES].sort());
});
test("OD-26 list and count queries share filters; counts ignore status, page and sort", () => {
  const filters = readParcelListFilters(new URLSearchParams("statuses=ASSIGNED,FAILED_DELIVERY&workerId=w&from=2026-11-01&to=2026-11-29&sort=city&page=2"));
  expect(listQuery(filters, "Nab")).toEqual({ statuses: "ASSIGNED,FAILED_DELIVERY", workerId: "w", from: "2026-11-01", to: "2026-11-29", sort: "city", direction: "desc", page: "2", pageSize: "25", search: "Nab" });
  expect(countsQuery(filters, "Nab")).toEqual({ workerId: "w", from: "2026-11-01", to: "2026-11-29", search: "Nab" });
  expect(parcelListHref("/app/parcels", { ...filters, page: 1 }, "")).toBe("/app/parcels?statuses=ASSIGNED%2CFAILED_DELIVERY&workerId=w&from=2026-11-01&to=2026-11-29&sort=city");
});
test("OD-26 list page carries total, names and server row actions; malformed actions are rejected", () => {
  const operation = { resource: "parcels" as const, query: {} };
  const data = parseData(operation, { companyId: company, items: [listRow(parcelA)], page: 1, pageSize: 25, hasNext: false, total: 132 }, company);
  expect(data).toMatchObject({ kind: "page", data: { total: 132, items: [{ id: parcelA, merchantName: "Fictional Merchant", driverName: null }] }, actions: { [parcelA]: { assign: true, startReturn: true, advanceReturn: false, transitions: [] } } });
  expect(parseData(operation, { companyId: company, items: [listRow(parcelA, { actions: { assign: "yes" } })], page: 1, pageSize: 25, hasNext: false, total: 1 }, company)).toBeNull();
  expect(parseData(operation, { companyId: company, items: [listRow(parcelA)], page: 1, pageSize: 25, hasNext: false, total: -1 }, company)).toBeNull();
});
test("OD-26 status counts are forwarded with filters and parsed with legacy counts kept separate", async () => {
  response = { total: 7, statuses: PARCEL_LIST_STATUSES.map((status, index) => ({ status, count: index === 2 ? 5 : 0 })), legacy: [{ status: "ON_HOLD", count: 2 }] };
  const result = await operationsForSession(jar, scope, { resource: "statusCounts", query: { merchantId: driverId, search: "x", unassigned: "true" } });
  expect(result).toMatchObject({ status: "ready", data: { kind: "statusCounts", total: 7, counts: { AT_WAREHOUSE: 5 }, legacy: 2 } });
  expect(requests[1]).toMatchObject({ path: "/parcels/status-counts", method: "GET", context: company });
  expect(requests[1].search).toContain("unassigned=true");
  response = { total: 1, statuses: [{ status: "AT_WAREHOUSE", count: "1" }], legacy: [] };
  expect((await operationsForSession(jar, scope, { resource: "statusCounts" })).status).toBe("unavailable");
});

test("OD-26/31 dashboard forwards important-only through the authenticated read layer", async () => {
  response = { counts: { total: 0 }, needsAttention: { failedDeliveries: 0, unassigned: 0, pendingPickups: null, pendingReturns: 0 },
    pipeline: [], legacyCount: 0, statusDistribution: [], money: [], attention: [], pendingReturns: [], recentActivity: [] };
  const result = await operationsForSession(jar, scope, { resource: "dashboard", query: { importantOnly: "true", from: "2026-11-29", to: "2026-11-30" } });
  expect(result).toMatchObject({ status: "ready", data: { kind: "dashboard", needsAttention: { pendingPickups: null } } });
  expect(requests[1]).toMatchObject({ path: "/parcel-operations/dashboard", method: "GET", context: company });
  expect(requests[1].search).toContain("importantOnly=true");
  const before = requests.length;
  expect(await operationsForSession(jar, { ...scope, companyId: driverId }, { resource: "dashboard", query: { importantOnly: "true" } })).toEqual({ status: "changed" });
  expect(requests.slice(before).map(request => request.path)).toEqual(["/auth/session"]);
});
test("OD-26 the list forwards multiple statuses within the query limits", async () => {
  response = { items: [], page: 1, pageSize: 25, hasNext: false, total: 0 };
  const statuses = PARCEL_LIST_STATUSES.join(",");
  expect((await operationsForSession(jar, scope, { resource: "parcels", query: { statuses, sort: "status" } })).status).toBe("ready");
  expect(new URL(`http://x${requests[1].search}`).searchParams.get("statuses")).toBe(statuses);
});
test("BR-107 bulk assignment sends only driver, items and note with company context", async () => {
  response = { workerId: driverId, succeeded: 1, failed: 1, results: [
    { id: parcelA, ok: true, status: "ASSIGNED", revision: 4 },
    { id: parcelB, ok: false, error: { statusCode: 409, message: "Record changed. Reload before retrying" } },
  ] };
  const result = await operationsForSession(jar, scope, { resource: "parcels", action: "bulkAssignment", input: {
    workerId: driverId, note: "Morning route", companyId: "foreign", items: [{ id: parcelA, revision: 3 }, { id: parcelB, revision: 1 }],
  } });
  expect(requests[1]).toMatchObject({ path: "/parcels/bulk-assignment", method: "POST", context: company,
    body: { workerId: driverId, note: "Morning route", items: [{ id: parcelA, revision: 3 }, { id: parcelB, revision: 1 }] } });
  expect(result).toEqual({ status: "ready", data: { kind: "bulkAssignment", succeeded: 1, failed: 1, results: [
    { id: parcelA, ok: true }, { id: parcelB, ok: false, reason: "stale" },
  ] } });
});
test("BR-107 malformed bulk input is refused before dispatch", async () => {
  for (const items of [[], [{ id: "../x", revision: 1 }], [{ id: parcelA, revision: 0 }], [{ id: parcelA, revision: 1 }, { id: parcelA, revision: 1 }], Array.from({ length: 101 }, () => ({ id: parcelA, revision: 1 }))])
    expect(await operationsForSession(jar, scope, { resource: "parcels", action: "bulkAssignment", input: { workerId: driverId, items } })).toEqual({ status: "invalid" });
  expect(requests).toHaveLength(0);
});
test("BR-107 a response that hides or invents results is never a success", async () => {
  const input = { workerId: driverId, items: [{ id: parcelA, revision: 3 }, { id: parcelB, revision: 1 }] };
  for (const bad of [
    { succeeded: 2, failed: 0, results: [{ id: parcelA, ok: true }] },
    { succeeded: 2, failed: 0, results: [{ id: parcelA, ok: true }, { id: "10000000-0000-4000-8000-0000000000c3", ok: true }] },
    { succeeded: 2, failed: 0, results: [{ id: parcelA, ok: true }, { id: parcelB, ok: false, error: { statusCode: 409, message: "x" } }] },
  ]) {
    response = { workerId: driverId, ...bad };
    expect(await operationsForSession(jar, scope, { resource: "parcels", action: "bulkAssignment", input })).toEqual({ status: "uncertain" });
  }
});
test("BR-107 per-parcel failures map to safe reasons", () => {
  expect(bulkFailureReason({ statusCode: 409, message: "Record changed. Reload before retrying" })).toBe("stale");
  expect(bulkFailureReason({ statusCode: 409, message: "Parcel cannot be assigned in this state" })).toBe("state");
  expect(bulkFailureReason({ statusCode: 409, message: "Record the current driver handback before reassigning the parcel" })).toBe("custody");
  expect(bulkFailureReason({ statusCode: 404, message: "Parcel not found" })).toBe("not-found");
  expect(bulkFailureReason({ statusCode: 403, message: "anything" })).toBe("forbidden");
  expect(bulkFailureReason({ statusCode: 500, message: "SELECT private" })).toBe("other");
});
test("OD-21 COD and age display with Latin digits in both locales", () => {
  expect(displayCod("45.00", "ILS", "en")).toBe("45 ₪");
  expect(displayCod("45.50", "ILS", "ar")).toBe("45.50 ₪");
  expect(displayCod("1250.000", "JOD", "en")).toBe("1,250 JOD");
  expect(displayCod("bad", "ILS", "en")).toBe("—");
  const now = Date.parse("2026-11-29T10:00:00Z");
  expect(formatRelativeAge("2026-11-27T09:00:00Z", now, "en")).toBe("2 days ago");
  expect(formatRelativeAge("2026-11-29T07:00:00Z", now, "en")).toBe("3 hours ago");
  expect(formatRelativeAge("2026-11-24T09:00:00Z", now, "ar")).toMatch(/5/);
  expect(formatRelativeAge("2026-11-24T09:00:00Z", now, "ar")).not.toMatch(/[٠-٩]/);
  expect(formatRelativeAge("nope", now, "en")).toBe("—");
});
test("OD-26 the browser read route accepts status counts but never a bulk write", () => {
  expect(isReadRequest({ area: "operations", scope, operation: { resource: "statusCounts", query: { search: "x" } } })).toBe(true);
  expect(isReadRequest({ area: "operations", scope, operation: { resource: "parcels", action: "bulkAssignment" } })).toBe(false);
});
test("OD-35 one shared stage grouping covers every reachable status exactly once", () => {
  expect(PARCEL_STATUS_GROUPS.map((group) => [group.label, group.statuses])).toEqual([
    ["Intake", ["CREATED", "RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE"]],
    ["Delivery", ["ASSIGNED", "OUT_FOR_DELIVERY", "FAILED_DELIVERY"]],
    ["Returns", ["RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE"]],
    ["Closed", ["DELIVERED", "RETURNED_TO_MERCHANT", "CANCELLED"]],
  ]);
  const grouped = PARCEL_STATUS_GROUPS.flatMap((group) => group.statuses);
  expect(new Set(grouped).size).toBe(grouped.length);
});
test("OD-35 group tabs: active group, chip toggling and attention", () => {
  const [intake, delivery, returns, closed] = PARCEL_STATUS_GROUPS;
  expect(activeStatusGroup([])).toBeNull();
  expect(activeStatusGroup(["OUT_FOR_DELIVERY", "FAILED_DELIVERY"])).toBe(delivery);
  expect(activeStatusGroup(["AT_WAREHOUSE", "DELIVERED"])).toBeUndefined();
  // From "All in group", a chip narrows to that status; toggling the last one off returns to the whole group.
  expect(toggleGroupStatus(delivery, [...delivery.statuses], "FAILED_DELIVERY")).toEqual(["FAILED_DELIVERY"]);
  expect(toggleGroupStatus(delivery, ["FAILED_DELIVERY"], "ASSIGNED")).toEqual(["ASSIGNED", "FAILED_DELIVERY"]);
  expect(toggleGroupStatus(delivery, ["FAILED_DELIVERY"], "FAILED_DELIVERY")).toEqual([...delivery.statuses]);
  const counts = Object.fromEntries(PARCEL_STATUS_GROUPS.flatMap((group) => group.statuses).map((status) => [status, 0]));
  expect(PARCEL_STATUS_GROUPS.map((group) => groupNeedsAttention(group, counts))).toEqual([false, false, false, false]);
  expect(groupNeedsAttention(delivery, { ...counts, FAILED_DELIVERY: 2 })).toBe(true);
  expect(groupNeedsAttention(returns, { ...counts, RETURN_IN_PROGRESS: 1 })).toBe(true);
  // Cancellation is terminal: it never flags Closed as needing action.
  expect(groupNeedsAttention(closed, { ...counts, CANCELLED: 9 })).toBe(false);
  expect(groupNeedsAttention(intake, { ...counts, CREATED: 9 })).toBe(false);
  expect(groupCount(delivery, { ...counts, ASSIGNED: 4, FAILED_DELIVERY: 2 })).toBe(6);
});
