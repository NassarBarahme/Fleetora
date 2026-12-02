import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handlePlatform } from "@/features/platform/platform.route";
const userId = "10000000-0000-4000-8000-000000000001";
const planId = "20000000-0000-4000-8000-000000000001";
const plan = {
  id: planId,
  status: "ACTIVE",
  legacy: false,
  revision: 1,
  versionId: "20000000-0000-4000-8000-000000000002",
  version: 1,
  nameAr: "الباقة الأساسية",
  nameEn: "Basic",
  descriptionAr: null,
  descriptionEn: "For small companies",
  maxDrivers: 5,
  maxStaffUsers: null,
  maxMerchants: 20,
  maxParcelsPerMonth: 1000,
  createdAt: "2026-11-29T10:00:00Z",
  updatedAt: "2026-11-29T10:00:00Z",
};
const fields = {
  nameAr: "الباقة الأساسية",
  nameEn: "Basic",
  descriptionAr: null,
  descriptionEn: "For small companies",
  maxDrivers: 5,
  maxStaffUsers: null,
  maxMerchants: 20,
  maxParcelsPerMonth: 1000,
};
let server: Server,
  oldApi: string | undefined,
  company: boolean,
  paths: string[],
  bodies: Record<string, unknown>,
  status: number,
  message: string,
  payload: unknown;
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  server = createServer(async (req, res) => {
    paths.push(`${req.method} ${req.url ?? ""}`);
    res.setHeader("Content-Type", "application/json");
    let text = "";
    for await (const chunk of req) text += chunk;
    if (text) bodies[`${req.method} ${req.url}`] = JSON.parse(text);
    if (req.url === "/auth/session")
      return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Fixture", email: null, role: company ? "COMPANY_ADMIN" : "PLATFORM_ADMIN", orgId: company ? userId : null, company: company ? { id: userId, name: "Company", currency: "ILS" } : null } }));
    if (status !== 200) return res.writeHead(status).end(JSON.stringify({ message }));
    return res.end(JSON.stringify({ success: true, data: payload }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = oldApi;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(() => {
  paths = [];
  bodies = {};
  company = false;
  status = 200;
  message = "";
  payload = { plan };
});
const request = (input: unknown) =>
  new NextRequest("http://localhost:3100/api/platform", {
    method: "POST",
    headers: { Host: "localhost:3100", Origin: "http://localhost:3100", Cookie: "fleetora_access=fixture", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
const backendPaths = () => paths.filter((path) => !path.endsWith("/auth/session"));

test("OD-60 lists plans by status and validates the list response", async () => {
  payload = { items: [plan, { ...plan, id: "20000000-0000-4000-8000-000000000009", legacy: true, maxDrivers: null }] };
  for (const filter of ["ACTIVE", "ARCHIVED", "ALL"]) {
    const response = await handlePlatform(request({ action: "plans", status: filter, userId }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
  expect(backendPaths()).toEqual(["GET /platform/plans?status=ACTIVE", "GET /platform/plans?status=ARCHIVED", "GET /platform/plans?status=ALL"]);
  payload = { items: [{ ...plan, maxDrivers: "5" }] };
  expect(await (await handlePlatform(request({ action: "plans", status: "ACTIVE", userId }))).json()).toEqual({ status: "unavailable" });
  expect((await handlePlatform(request({ action: "plans", status: "LEGACY", userId }))).status).toBe(400);
});
test("OD-60 forwards exactly the plan fields for create, new version and archive", async () => {
  expect((await handlePlatform(request({ action: "createPlan", ...fields, userId }))).status).toBe(200);
  expect((await handlePlatform(request({ action: "versionPlan", id: planId, revision: 3, ...fields, userId }))).status).toBe(200);
  expect((await handlePlatform(request({ action: "archivePlan", id: planId, revision: 4, userId }))).status).toBe(200);
  expect((await handlePlatform(request({ action: "plan", id: planId, userId }))).status).toBe(503);
  payload = { plan, versions: [{ id: plan.versionId, version: 1, nameAr: plan.nameAr, nameEn: plan.nameEn, createdAt: plan.createdAt }] };
  expect((await handlePlatform(request({ action: "plan", id: planId, userId }))).status).toBe(200);
  expect(bodies).toEqual({
    "POST /platform/plans": fields,
    [`POST /platform/plans/${planId}/versions`]: { ...fields, revision: 3 },
    [`POST /platform/plans/${planId}/archive`]: { revision: 4 },
  });
  expect(backendPaths()).toContain(`GET /platform/plans/${planId}`);
});
test("OD-60 rejects protected fields, invalid limits and invalid names before the backend", async () => {
  const invalid: Record<string, unknown>[] = [
    { action: "createPlan", ...fields, systemKey: "LEGACY" },
    { action: "createPlan", ...fields, status: "ARCHIVED" },
    { action: "createPlan", ...fields, legacy: true },
    { action: "createPlan", ...fields, maxDrivers: -1 },
    { action: "createPlan", ...fields, maxMerchants: 1.5 },
    { action: "createPlan", ...fields, maxParcelsPerMonth: "100" },
    { action: "createPlan", ...fields, maxStaffUsers: 1_000_000_001 },
    { action: "createPlan", ...fields, nameAr: "   " },
    { action: "createPlan", ...fields, nameEn: "x".repeat(121) },
    { action: "createPlan", ...fields, descriptionEn: "x".repeat(501) },
    { action: "versionPlan", id: planId, ...fields },
    { action: "versionPlan", id: "not-a-uuid", revision: 1, ...fields },
    { action: "archivePlan", id: planId, revision: 0 },
    { action: "archivePlan", id: planId, revision: 1, nameEn: "Extra" },
  ];
  for (const input of invalid) expect((await handlePlatform(request({ ...input, userId }))).status, JSON.stringify(input)).toBe(400);
  expect(paths).toEqual([]);
});
test("OD-58/OD-60 maps locked, archived and stale conflicts to their own statuses", async () => {
  status = 409;
  for (const [backend, expected] of [["Legacy plan is locked", "legacy-locked"], ["Archived plans are read-only", "archived"], ["Plan changed; reload and try again", "conflict"]] as const) {
    message = backend;
    const response = await handlePlatform(request({ action: "archivePlan", id: planId, revision: 1, userId }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ status: expected });
  }
});
test("OD-55 company sessions cannot reach the plan catalogue", async () => {
  company = true;
  for (const input of [{ action: "plans", status: "ACTIVE" }, { action: "plan", id: planId }, { action: "createPlan", ...fields }, { action: "archivePlan", id: planId, revision: 1 }])
    expect((await handlePlatform(request({ ...input, userId }))).status).toBe(403);
  expect(backendPaths()).toEqual([]);
});
