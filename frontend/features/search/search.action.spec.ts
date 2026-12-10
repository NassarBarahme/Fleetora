import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { accessCookie } from "@/lib/auth/cookies.server";
import { requestCountsForSession, searchForSession } from "./search.server";

// OD-220: the header search and the "New requests" count go through the same trusted-session boundary as every company read.
let backend: Server;
let originalApi: string | undefined;
let role: string;
let sessionCompany: string;
let responseCompany: string;
let searchBody: Record<string, unknown> | null;
let countsBody: Record<string, unknown> | null;
let backendStatus: number;
let requests: { path: string; search: string; authorization: string | undefined; context: string | undefined }[];
const scope = { userId: "user-1", companyId: "company-a" };
const jar = { get: (name: string) => (name === accessCookie ? { value: "fixture-access" } : undefined), set: () => undefined, delete: () => undefined };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const parcel = { id: uuid(1), trackingNumber: "1234567897", recipientName: "Rima", recipientPhone: "+970599300301", status: "CREATED" };
const named = { id: uuid(2), name: "Alpha Trading", phone: "0591111111" };

test.beforeAll(async () => {
  originalApi = process.env.FLEETORA_API_URL;
  backend = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    requests.push({
      path: url.pathname, search: url.search, authorization: request.headers.authorization,
      context: typeof request.headers["x-fleetora-company-context"] === "string" ? request.headers["x-fleetora-company-context"] : undefined,
    });
    const send = (status: number, data: unknown) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ success: status < 400, data }));
    if (url.pathname === "/auth/session") return send(200, { id: "user-1", name: "User", email: null, role, orgId: role === "PLATFORM_ADMIN" ? null : sessionCompany, company: role === "PLATFORM_ADMIN" ? null : { id: sessionCompany, name: "Company", currency: "ILS" } });
    if (backendStatus !== 200) return send(backendStatus, {});
    if (url.pathname === "/search") return send(200, searchBody ?? { companyId: responseCompany, parcels: [parcel], merchants: [named], drivers: [named] });
    if (url.pathname === "/parcel-requests/counts") return send(200, countsBody ?? { companyId: responseCompany, parcelChanges: 2, settlements: 1, total: 3 });
    return send(404, {});
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("Fixture address unavailable");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (originalApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = originalApi;
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(() => {
  role = "COMPANY_ADMIN"; sessionCompany = "company-a"; responseCompany = "company-a"; searchBody = null; countsBody = null; backendStatus = 200; requests = [];
});
const dataRequests = () => requests.filter((request) => request.path !== "/auth/session");

for (const allowed of ["COMPANY_ADMIN", "OPERATIONS", "ACCOUNTANT", "WAREHOUSE"]) {
  test(`${allowed} searches with the trusted bearer and company context`, async () => {
    role = allowed;
    const result = await searchForSession(jar, scope, "1234567897");
    expect(result).toEqual({ status: "ready", groups: { parcels: [parcel], merchants: [named], drivers: [named] } });
    expect(dataRequests()).toEqual([{ path: "/search", search: "?q=1234567897", authorization: "Bearer fixture-access", context: "company-a" }]);
  });
}

for (const denied of ["PLATFORM_ADMIN", "MERCHANT"]) {
  test(`${denied} never reaches the search endpoint`, async () => {
    role = denied;
    expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "forbidden" });
    expect(dataRequests()).toEqual([]);
  });
}

test("encodes the term and sends nothing for fewer than two characters or more than 100", async () => {
  expect(await searchForSession(jar, scope, "a b&c")).toMatchObject({ status: "ready" });
  expect(dataRequests()[0].search).toBe("?q=a%20b%26c");
  requests = [];
  expect(await searchForSession(jar, scope, "a")).toEqual({ status: "ready", groups: { parcels: [], merchants: [], drivers: [] } });
  expect(await searchForSession(jar, scope, "   ")).toEqual({ status: "ready", groups: { parcels: [], merchants: [], drivers: [] } });
  expect(await searchForSession(jar, scope, "x".repeat(101))).toEqual({ status: "invalid" });
  expect(dataRequests()).toEqual([]);
});

test("keeps a group the role cannot search as null, and drops nothing else", async () => {
  role = "WAREHOUSE";
  searchBody = { companyId: "company-a", parcels: [parcel], merchants: null, drivers: null };
  expect(await searchForSession(jar, scope, "1234")).toEqual({ status: "ready", groups: { parcels: [parcel], merchants: null, drivers: null } });
});

test("rejects a stale user or company scope and a response from another company", async () => {
  sessionCompany = "company-b";
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "changed" });
  expect(dataRequests()).toEqual([]);
  sessionCompany = "company-a"; responseCompany = "company-b";
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "changed" });
});

test("a malformed response is unavailable, never an empty result", async () => {
  searchBody = { companyId: "company-a", parcels: [{ id: "not-a-uuid" }], merchants: [], drivers: [] };
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "unavailable" });
  searchBody = { companyId: "company-a", parcels: "x", merchants: [], drivers: [] };
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "unavailable" });
});

test("a refused or rate-limited search is unavailable and exposes no body", async () => {
  backendStatus = 429;
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "unavailable" });
  backendStatus = 403;
  expect(await searchForSession(jar, scope, "alpha")).toEqual({ status: "forbidden" });
});

for (const [allowed, expected] of [["COMPANY_ADMIN", 3], ["OPERATIONS", 3], ["ACCOUNTANT", 3]] as const) {
  test(`${allowed} reads the pending request count`, async () => {
    role = allowed;
    expect(await requestCountsForSession(jar, scope)).toEqual({ status: "ready", counts: { parcelChanges: 2, settlements: 1, total: expected } });
    expect(dataRequests()).toEqual([{ path: "/parcel-requests/counts", search: "", authorization: "Bearer fixture-access", context: "company-a" }]);
  });
}

test("warehouse staff and merchants never request the count", async () => {
  for (const denied of ["WAREHOUSE", "MERCHANT", "PLATFORM_ADMIN"]) {
    role = denied;
    expect(await requestCountsForSession(jar, scope)).toEqual({ status: "forbidden" });
  }
  expect(dataRequests()).toEqual([]);
});

test("the count rejects another company's response and malformed numbers", async () => {
  responseCompany = "company-b";
  expect(await requestCountsForSession(jar, scope)).toEqual({ status: "changed" });
  responseCompany = "company-a";
  for (const bad of [{ parcelChanges: -1, settlements: null, total: -1 }, { parcelChanges: 1.5, settlements: null, total: 1 }, { parcelChanges: "2", settlements: null, total: 2 }, { parcelChanges: null, settlements: null }]) {
    countsBody = { companyId: "company-a", ...bad };
    expect(await requestCountsForSession(jar, scope)).toEqual({ status: "unavailable" });
  }
});
