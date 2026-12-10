import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handleCompany } from "@/features/companies/company.route";

const userId = "10000000-0000-4000-8000-000000000001", companyId = "10000000-0000-4000-8000-000000000002";
const usage = (id: string) => ({
  companyId: id, month: { month: "2026-12", from: "2026-11-30T22:00:00Z", to: "2026-12-31T22:00:00Z" },
  items: [
    { key: "drivers", limitKey: "maxDrivers", used: 4, limit: 5, level: "NEAR" },
    { key: "staffUsers", limitKey: "maxStaffUsers", used: 1, limit: 3, level: "OK" },
    { key: "merchants", limitKey: "maxMerchants", used: 0, limit: null, level: "UNLIMITED" },
    { key: "parcelsThisMonth", limitKey: "maxParcelsPerMonth", used: 12, limit: 12, level: "AT_LIMIT" },
  ],
});
let server: Server, oldApi: string | undefined, role: string, foreign: boolean, seen: { path: string; context: string | undefined }[];
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Admin", email: null, role, orgId: companyId, company: { id: companyId, name: "Company", currency: "ILS", approvalStatus: "ACTIVE" } } }));
    seen.push({ path: req.url ?? "", context: typeof req.headers["x-fleetora-company-context"] === "string" ? req.headers["x-fleetora-company-context"] : undefined });
    res.end(JSON.stringify({ success: true, data: usage(foreign ? userId : companyId) }));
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
test.beforeEach(() => { role = "COMPANY_ADMIN"; foreign = false; seen = []; });
const request = (input: unknown, origin = "http://localhost:3100") =>
  new NextRequest("http://localhost:3100/api/company", {
    method: "POST",
    headers: { Origin: origin, Host: "localhost:3100", Cookie: "fleetora_access=fixture", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

test("OD-213 the usage action reads the own company usage with the server-resolved company header", async () => {
  const response = await handleCompany(request({ action: "usage", userId, companyId }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.status).toBe("ready");
  expect(body.data.companyId).toBe(companyId);
  expect(body.data.items).toHaveLength(4);
  expect(seen).toEqual([{ path: "/company/usage", context: companyId }]);
});

test("OD-213 the usage action refuses staff roles, other origins, stale identity and extra fields before dispatch", async () => {
  role = "OPERATIONS";
  expect((await handleCompany(request({ action: "usage", userId, companyId }))).status).toBe(403);
  role = "COMPANY_ADMIN";
  expect((await handleCompany(request({ action: "usage", userId, companyId }, "https://evil.invalid"))).status).toBe(403);
  expect((await handleCompany(request({ action: "usage", userId, companyId: userId }))).status).toBe(409);
  expect((await handleCompany(request({ action: "usage", userId, companyId, name: "Injected" }))).status).toBe(400);
  expect(seen).toEqual([]);
});

test("OD-213 a usage payload that belongs to another company is never passed on", async () => {
  foreign = true;
  const response = await handleCompany(request({ action: "usage", userId, companyId }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
});
