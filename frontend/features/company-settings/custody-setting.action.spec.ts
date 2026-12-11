import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handleCompany } from "@/features/companies/company.route";
import { isCompany } from "@/features/companies/company-contract";
import { custodySaveMessage, custodyNeedsConfirmation } from "./custody-setting";

const userId = "10000000-0000-4000-8000-000000000001", companyId = "10000000-0000-4000-8000-000000000002";
const company = (on: boolean, revision = 4) => ({
  id: companyId, name: "Company", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE",
  rejectionReason: null, currency: "ILS", platformPlan: null, revision, requireCustodyBeforeStart: on,
});
let server: Server, oldApi: string | undefined, role: string, answer: { status: number; body: unknown };
let seen: { method: string; path: string; context: string | undefined; body: unknown }[];
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Admin", email: null, role, orgId: companyId, company: { id: companyId, name: "Company", currency: "ILS", approvalStatus: "ACTIVE" } } }));
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", path: req.url ?? "", context: typeof req.headers["x-fleetora-company-context"] === "string" ? req.headers["x-fleetora-company-context"] : undefined, body: raw ? JSON.parse(raw) : null });
      res.statusCode = answer.status;
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing owned port");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL; else process.env.FLEETORA_API_URL = oldApi;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(() => { role = "COMPANY_ADMIN"; seen = []; answer = { status: 200, body: { success: true, data: { company: company(true, 5) } } }; });
const request = (input: unknown) =>
  new NextRequest("http://localhost:3100/api/company", {
    method: "POST",
    headers: { Origin: "http://localhost:3100", Host: "localhost:3100", Cookie: "fleetora_access=fixture", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

test("OD-234 the custody action saves the switch with the revision through PATCH company/settings/custody", async () => {
  const response = await handleCompany(request({ action: "custody", userId, companyId, revision: 4, requireCustodyBeforeStart: true }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.status).toBe("ready");
  expect(body.data.company.requireCustodyBeforeStart).toBe(true);
  expect(seen).toEqual([{ method: "PATCH", path: "/company/settings/custody", context: companyId, body: { revision: 4, requireCustodyBeforeStart: true } }]);
});

test("OD-234 the custody action refuses other roles, a non-boolean value, a missing revision and extra fields before dispatch", async () => {
  for (const other of ["OPERATIONS", "WAREHOUSE", "ACCOUNTANT"]) {
    role = other;
    expect((await handleCompany(request({ action: "custody", userId, companyId, revision: 4, requireCustodyBeforeStart: true }))).status, other).toBe(403);
  }
  role = "COMPANY_ADMIN";
  for (const input of [
    { revision: 4, requireCustodyBeforeStart: "true" },
    { revision: 4 },
    { requireCustodyBeforeStart: true },
    { revision: 4, requireCustodyBeforeStart: true, name: "Injected" },
  ])
    expect((await handleCompany(request({ action: "custody", userId, companyId, ...input }))).status, JSON.stringify(input)).toBe(400);
  expect(seen).toEqual([]);
});

test("OD-234 backend refusals map to calm statuses: 409 conflict, 403 forbidden, 400 invalid", async () => {
  for (const [status, expected] of [[409, "conflict"], [403, "forbidden"], [400, "invalid"]] as const) {
    answer = { status, body: { success: false, message: "Server message" } };
    const body = await (await handleCompany(request({ action: "custody", userId, companyId, revision: 4, requireCustodyBeforeStart: false }))).json();
    expect(body.status, String(status)).toBe(expected);
  }
});

test("OD-234 the company contract accepts the switch only as a boolean, and stays valid without it", () => {
  expect(isCompany(company(true))).toBe(true);
  const { requireCustodyBeforeStart: _drop, ...older } = company(false);
  void _drop;
  expect(isCompany(older)).toBe(true);
  expect(isCompany({ ...company(true), requireCustodyBeforeStart: "yes" })).toBe(false);
});

test("OD-234 turning the switch on asks first; turning it off does not", () => {
  expect(custodyNeedsConfirmation(true)).toBe(true);
  expect(custodyNeedsConfirmation(false)).toBe(false);
});

test("OD-234 every save outcome has a calm message key", () => {
  expect(custodySaveMessage("ready", true)).toBe("custody.savedOn");
  expect(custodySaveMessage("ready", false)).toBe("custody.savedOff");
  expect(custodySaveMessage("conflict", true)).toBe("custody.conflict");
  expect(custodySaveMessage("conflict", true, true)).toBe("custody.readOnlyCompany");
  expect(custodySaveMessage("forbidden", true)).toBe("custody.forbidden");
  for (const status of ["invalid", "unavailable", "changed", "unauthenticated"]) expect(custodySaveMessage(status, true), status).toBe("custody.unavailable");
});
