import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { planLimitFrom } from "@/lib/api/plan-limit";
import { planLimitMessages } from "@/lib/plan-limit-copy";
import { translate } from "@/lib/i18n";
import { operationsForSession } from "@/features/operations/operations.server";
import { writeDriverForSession } from "@/features/drivers/drivers.server";
import { writeStaffForSession } from "@/features/staff/staff.server";

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const memberId = "10000000-0000-4000-8000-000000000003";
const scope = { userId, companyId };
const jar = {
  get: (name: string) => (name.includes("access") ? { value: "fixture-access" } : undefined),
  set() {},
  delete() {},
};
let backend: Server;
let oldApi: string | undefined;
let conflict: Record<string, unknown>;

const limitBody = (limit: string, used: number, max: number) => ({
  success: false,
  data: null,
  message: "Your company has reached its plan limit.",
  code: "PLAN_LIMIT_REACHED",
  details: { limit, used, max },
  timestamp: "2026-12-03T00:00:00Z",
});

test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  backend = createServer(async (req, res) => {
    for await (const _chunk of req) void _chunk;
    const path = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
    res.setHeader("Content-Type", "application/json");
    if (path === "/auth/session")
      return res.end(JSON.stringify({
        success: true,
        data: { id: userId, name: "Fixture", email: null, role: "COMPANY_ADMIN", orgId: companyId, company: { id: companyId, name: "Fixture company", currency: "ILS" } },
      }));
    res.statusCode = 409;
    res.end(JSON.stringify(conflict));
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

test("OD-90: recognizes only a well-formed PLAN_LIMIT_REACHED body", () => {
  expect(planLimitFrom(limitBody("maxDrivers", 5, 5))).toEqual({ limit: "maxDrivers", used: 5, max: 5 });
  // OD-91: the merchant-facing body has no details; the company app shows nothing it cannot verify.
  expect(planLimitFrom({ code: "PLAN_LIMIT_REACHED", message: "x" })).toBeNull();
  expect(planLimitFrom({ code: "OTHER", details: { limit: "maxDrivers", used: 1, max: 1 } })).toBeNull();
  expect(planLimitFrom(limitBody("maxEverything", 1, 1))).toBeNull();
  expect(planLimitFrom(limitBody("maxDrivers", -1, 1))).toBeNull();
  expect(planLimitFrom(null)).toBeNull();
});

test("OD-90: AR/EN messages name the limit with current and maximum", () => {
  const values = { used: 120, max: 120 };
  expect(translate("en", planLimitMessages.maxParcelsPerMonth, values)).toBe(
    "Your company has reached its plan limit for parcels this month (120 of 120). Contact the Fleetora platform team to change the plan.",
  );
  expect(translate("ar", planLimitMessages.maxParcelsPerMonth, values)).toBe(
    "وصلت شركتك إلى حد الباقة لعدد الطرود هذا الشهر (120 من 120). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
  );
  for (const key of ["maxDrivers", "maxStaffUsers", "maxMerchants"] as const) {
    expect(translate("en", planLimitMessages[key], { used: 3, max: 3 })).toContain("(3 of 3)");
    expect(translate("ar", planLimitMessages[key], { used: 3, max: 3 })).toContain("(3 من 3)");
  }
});

test("parcel and merchant creates carry the plan limit; other conflicts stay generic", async () => {
  conflict = limitBody("maxParcelsPerMonth", 10, 10);
  const parcel = {
    merchantId: memberId, zoneId: memberId, finalCustomerAmount: "150.00", pricingVersion: "c".repeat(64), collectionMode: "COD",
    recipientName: "Fixture recipient", recipientPhone: "+000000000", destination: "Fixture destination", description: "Fixture goods", pieces: 1,
  };
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel }))
    .toEqual({ status: "conflict", refusal: { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxParcelsPerMonth", used: 10, max: 10 } } });
  conflict = { success: false, data: null, message: "Record changed or conflicts with an existing operation" };
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel })).toEqual({ status: "conflict" });
});

test("driver create carries the plan limit; the session is kept (409, not a sign-out)", async () => {
  conflict = limitBody("maxDrivers", 2, 2);
  expect(await writeDriverForSession(jar, scope, { kind: "create", input: { name: "Amina Driver", phone: "+970599000001" } }))
    .toEqual({ status: "conflict", refusal: { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxDrivers", used: 2, max: 2 } } });
});

test("staff invitation and reactivation carry the staff limit", async () => {
  conflict = limitBody("maxStaffUsers", 3, 3);
  expect(await writeStaffForSession(jar, scope, { action: "issue", email: "accountant@example.com", role: "ACCOUNTANT" }))
    .toEqual({ status: "conflict", refusal: { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxStaffUsers", used: 3, max: 3 } } });
  expect(await writeStaffForSession(jar, scope, { action: "setActive", id: memberId, active: true }))
    .toEqual({ status: "conflict", refusal: { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxStaffUsers", used: 3, max: 3 } } });
  // The shared layer carries the refusal for every write; a plain conflict still stays bare.
  expect(await writeStaffForSession(jar, scope, { action: "setRole", id: memberId, role: "OPERATIONS" }))
    .toEqual({ status: "conflict", refusal: { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxStaffUsers", used: 3, max: 3 } } });
  conflict = { success: false, data: null, message: "Record changed or conflicts with an existing operation" };
  expect(await writeStaffForSession(jar, scope, { action: "setRole", id: memberId, role: "OPERATIONS" })).toEqual({ status: "conflict" });
});
