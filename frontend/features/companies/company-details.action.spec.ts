import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handlePlatform } from "@/features/platform/platform.route";
import { isCompanyDetails, isCompanyPage, isCompanyUsage } from "./company-contract";
import { companyActions } from "./company-actions";
import { readCompanyList } from "./company-list";
import { usageTone } from "@/components/ui/usage-meter";

const userId = "10000000-0000-4000-8000-000000000001";
const companyId = "30000000-0000-4000-8000-000000000001";
const planId = "20000000-0000-4000-8000-000000000001";
const company = {
  id: companyId, name: "Al-Quds Express", phone: "0591234567", address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE",
  rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الأساسية", nameEn: "Basic", version: 2 }, revision: 2,
  createdAt: "2026-01-16T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z",
};
const page = { items: [{ ...company, city: "Ramallah" }], page: 1, pageSize: 25, hasNext: false, total: 7, counts: { ALL: 7, PENDING: 2, ACTIVE: 3, SUSPENDED: 1, REJECTED: 1 } };
const usage = {
  companyId, month: { month: "2026-12", from: "2026-11-30T22:00:00Z", to: "2026-12-31T22:00:00Z" },
  items: [
    { key: "drivers", limitKey: "maxDrivers", used: 12, limit: 12, level: "AT_LIMIT" },
    { key: "staffUsers", limitKey: "maxStaffUsers", used: 1, limit: 3, level: "OK" },
    { key: "merchants", limitKey: "maxMerchants", used: 40, limit: null, level: "UNLIMITED" },
    { key: "parcelsThisMonth", limitKey: "maxParcelsPerMonth", used: 850, limit: 1000, level: "NEAR" },
  ],
};
const details = {
  company, primaryAdminId: "u1", admins: [{ id: "u1", name: "Samer", email: "samer@example.invalid", active: true, verified: true }],
  headquarters: { locality: "Ramallah", street: "Main street", landmark: null },
  statusHistory: [
    { id: "e2", action: "COMPANY_APPROVED", from: "PENDING", to: "ACTIVE", reason: null, actorName: "Owner", at: "2026-01-17T08:00:00Z" },
    { id: "e1", action: "COMPANY_REGISTRATION_REQUESTED", from: null, to: "PENDING", reason: null, actorName: "Samer", at: "2026-01-16T08:00:00Z" },
  ],
  events: [],
};

test.describe("OD-74 actions by company status", () => {
  test("one primary action per status; the rest in the menu", () => {
    expect(companyActions("PENDING")).toEqual({ primary: "approve", menu: ["reject", "changePlan"] });
    expect(companyActions("ACTIVE")).toEqual({ primary: "changePlan", menu: ["suspend"] });
    expect(companyActions("SUSPENDED")).toEqual({ primary: "reactivate", menu: ["changePlan"] });
    expect(companyActions("REJECTED")).toEqual({ primary: null, menu: ["changePlan"] });
    expect(companyActions("UNKNOWN")).toEqual({ primary: null, menu: [] });
  });
});

test.describe("OD-73 usage tone", () => {
  test("maps server levels to status tones and never invents a level", () => {
    expect(usageTone("OK")).toBe("neutral");
    expect(usageTone("NEAR")).toBe("warning");
    expect(usageTone("AT_LIMIT")).toBe("danger");
    expect(usageTone("UNLIMITED")).toBe("neutral");
  });
});

test.describe("response contracts", () => {
  test("accept the list page with total and tab counts, details with history and usage", () => {
    expect(isCompanyPage(page)).toBe(true);
    expect(isCompanyDetails(details)).toBe(true);
    expect(isCompanyUsage(usage)).toBe(true);
  });
  test("reject malformed totals, history entries and usage levels", () => {
    expect(isCompanyPage({ ...page, total: "7" })).toBe(false);
    expect(isCompanyPage({ ...page, counts: { ALL: 7 } })).toBe(false);
    expect(isCompanyDetails({ ...details, statusHistory: [{ ...details.statusHistory[0], to: "GRACE" }] })).toBe(false);
    expect(isCompanyUsage({ ...usage, items: [{ ...usage.items[0], level: "EXCEEDED" }] })).toBe(false);
    expect(isCompanyUsage({ ...usage, items: [{ ...usage.items[0], used: -1 }] })).toBe(false);
  });
});

test.describe("BFF route and list total", () => {
  let server: Server, oldApi: string | undefined, seen: string[], reply: { status: number; body: unknown };
  test.beforeAll(async () => {
    oldApi = process.env.FLEETORA_API_URL;
    server = createServer(async (req, res) => {
      for await (const _chunk of req) void _chunk;
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/auth/session") return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Owner", email: "o@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null } }));
      seen.push(req.url ?? "");
      res.writeHead(reply.status).end(JSON.stringify(reply.body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test address");
    process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}/`;
  });
  test.beforeEach(() => { seen = []; reply = { status: 200, body: { success: true, data: page } }; });
  test.afterAll(async () => {
    if (oldApi === undefined) delete process.env.FLEETORA_API_URL; else process.env.FLEETORA_API_URL = oldApi;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const call = (body: Record<string, unknown>) => handlePlatform(new NextRequest("http://localhost:3100/api/platform", {
    method: "POST", body: JSON.stringify({ userId, ...body }),
    headers: { origin: "http://localhost:3100", host: "localhost:3100", cookie: "fleetora_access=a" },
  }));
  test("OD-75 forwards the plan filter and rejects a malformed one before the backend", async () => {
    expect((await call({ action: "companies", page: 1, pageSize: 25, search: "", status: "ACTIVE", planId })).status).toBe(200);
    expect(seen).toEqual([`/platform/companies?${new URLSearchParams({ page: "1", pageSize: "25", search: "", status: "ACTIVE", planId })}`]);
    seen = [];
    expect((await call({ action: "companies", page: 1, pageSize: 25, search: "", status: "", planId: "basic" })).status).toBe(400);
    expect(seen).toEqual([]);
  });
  test("OD-73 reads usage through an allowlisted action and rejects malformed usage", async () => {
    reply = { status: 200, body: { success: true, data: usage } };
    const ok = await call({ action: "companyUsage", id: companyId });
    expect(ok.status).toBe(200);
    expect(seen).toEqual([`/platform/companies/${companyId}/usage`]);
    expect((await call({ action: "companyUsage", id: "../plans" })).status).toBe(400);
    reply = { status: 200, body: { success: true, data: { ...usage, items: "none" } } };
    expect((await call({ action: "companyUsage", id: companyId })).status).toBe(503);
  });
  test("the list total comes from the server in one request", async () => {
    const requests: Record<string, unknown>[] = [];
    const result = await readCompanyList(async (input) => { requests.push(input); return { status: "ready", data: page }; }, { status: "", search: "" });
    expect(result).toMatchObject({ status: "ready", total: 7 });
    expect(requests).toHaveLength(1);
  });
});
