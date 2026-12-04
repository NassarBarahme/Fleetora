import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { companyRefusalFrom, type CompanyRefusal } from "@/lib/api/company-refusal";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { translate, type Locale } from "@/lib/i18n";
import { operationsForSession } from "@/features/operations/operations.server";
import { writeDriverForSession } from "@/features/drivers/drivers.server";
import { driverAccessForSession } from "@/features/drivers/driver-access.server";
import { writeStaffForSession } from "@/features/staff/staff.server";
import { acceptStaffInvitationAction } from "@/features/staff/accept-invitation.action";
import { fleetForSession } from "@/features/vehicles/vehicles.server";
import { writeWarehouseForSession } from "@/features/warehouses/warehouses.server";
import { trackingForSession } from "@/features/fleet/fleet.server";
import { pricingForSession } from "@/features/merchant-pricing/pricing.server";
import { merchantInvitationsForSession } from "@/features/merchant-access/merchant-invitations.server";
import { pickupsForSession } from "@/features/pickups/pickups.server";
import { requestsForSession } from "@/features/merchant-requests/requests.server";
import { handleCompany } from "@/features/companies/company.route";

/**
 * OD-90/OD-98: one shared refusal for the whole company app. Every company-app write path
 * turns a 409 PLAN_LIMIT_REACHED or SUBSCRIPTION_READ_ONLY into the same `refusal` before
 * its own 409 mapping; any other 409 keeps the feature's conflict.
 */
const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000003";
const scope = { userId, companyId };
const jar = {
  get: (name: string) => (name.includes("access") ? { value: "fixture-access" } : undefined),
  set() {},
  delete() {},
};
const t = (locale: Locale) => (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) => translate(locale, key, values);
const envelope = (code: string, details?: Record<string, unknown>) => ({
  success: false, data: null, message: "Refused", code, ...(details ? { details } : {}), timestamp: "2026-12-03T00:00:00Z",
});
const readOnlyBody = envelope("SUBSCRIPTION_READ_ONLY", { endedOn: "2026-11-01", readOnlySince: "2026-11-09" });
const limitBody = envelope("PLAN_LIMIT_REACHED", { limit: "maxDrivers", used: 5, max: 5 });
const readOnly: CompanyRefusal = { code: "SUBSCRIPTION_READ_ONLY", readOnly: { endedOn: "2026-11-01", readOnlySince: "2026-11-09" } };
const limit: CompanyRefusal = { code: "PLAN_LIMIT_REACHED", limit: { limit: "maxDrivers", used: 5, max: 5 } };
let backend: Server, oldApi: string | undefined, conflict: Record<string, unknown>;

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

test("recognizes only the two company-wide refusal codes", () => {
  expect(companyRefusalFrom(readOnlyBody)).toEqual(readOnly);
  expect(companyRefusalFrom(limitBody)).toEqual(limit);
  expect(companyRefusalFrom(envelope("SUBSCRIPTION_READ_ONLY"))).toEqual({ code: "SUBSCRIPTION_READ_ONLY", readOnly: { endedOn: null, readOnlySince: null } });
  // OD-91: a plan-limit body without verifiable numbers is not shown as a limit.
  expect(companyRefusalFrom(envelope("PLAN_LIMIT_REACHED"))).toBeNull();
  expect(companyRefusalFrom({ message: "Plate already used" })).toBeNull();
  expect(companyRefusalFrom(null)).toBeNull();
});

test("one AR/EN message per refusal, the same for every form", () => {
  expect(refusalMessage(readOnly, "en", t("en"))).toBe(
    "Your company's subscription ended on 01/11/2026 and is read-only since 09/11/2026. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.",
  );
  expect(refusalMessage(readOnly, "ar", t("ar"))).toBe(
    "انتهى اشتراك شركتك في 01/11/2026 وأصبحت للقراءة فقط منذ 09/11/2026. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة سجلات جديدة. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  );
  expect(refusalMessage(limit, "en", t("en"))).toBe(
    "Your company has reached its plan limit for drivers (5 of 5). Contact the Fleetora platform team to change the plan.",
  );
  expect(refusalMessage(limit, "ar", t("ar"))).toBe(
    "وصلت شركتك إلى حد الباقة لعدد السائقين (5 من 5). تواصل مع فريق منصة Fleetora لتغيير الباقة.",
  );
});

const parcel = {
  merchantId: id, zoneId: id, finalCustomerAmount: "150.00", pricingVersion: "c".repeat(64), collectionMode: "COD",
  recipientName: "Fixture recipient", recipientPhone: "+000000000", destination: "Fixture destination", description: "Fixture goods", pieces: 1,
};
const form = () => {
  const data = new FormData();
  data.set("name", "Fixture Member");
  data.set("password", "FixturePass1!");
  data.set("confirmPassword", "FixturePass1!");
  return data;
};
const companyRequest = (input: unknown) => new NextRequest("http://localhost:3100/api/company", {
  method: "POST",
  headers: { Origin: "http://localhost:3100", Host: "localhost:3100", Cookie: "fleetora_access=fixture", "Content-Type": "application/json" },
  body: JSON.stringify(input),
});

/** Every company-app write path, as a function returning its result for the current 409 body. */
const writes: [string, () => Promise<unknown>][] = [
  ["parcel create", () => operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel })],
  ["driver create", () => writeDriverForSession(jar, scope, { kind: "create", input: { name: "Amina Driver", phone: "+970599000001" } })],
  ["driver app invitation", () => driverAccessForSession(jar, scope, { id, kind: "invite" })],
  ["staff invitation", () => writeStaffForSession(jar, scope, { action: "issue", email: "accountant@example.com", role: "ACCOUNTANT" })],
  ["staff role", () => writeStaffForSession(jar, scope, { action: "setRole", id, role: "OPERATIONS" })],
  ["staff invitation acceptance", () => acceptStaffInvitationAction("a".repeat(64), { status: "idle" }, form())],
  ["vehicle registration", () => fleetForSession(jar, scope, { kind: "create", input: { manufacturer: "BMW", model: "320i", type: "CAR", plateNumber: "TEST-42" } })],
  ["warehouse create", () => writeWarehouseForSession(jar, scope, { kind: "create", input: { name: "Main Hub", address: "Fictional industrial zone 4" } })],
  ["headquarters", () => trackingForSession(jar, scope, { kind: "save-headquarters", input: { latitude: 31, longitude: 35, address: null, locality: "Ramallah", street: "Al-Irsal Street", landmark: "Opposite the municipality", expectedRevision: 0 } })],
  ["delivery pricing zone", () => pricingForSession(jar, scope, { kind: "save-zone", input: { name: "Fixture locality", city: "Fixture city", currency: "ILS", active: true, baseFee: "15.00" } })],
  ["merchant invitation", () => merchantInvitationsForSession(jar, scope, id, { action: "issue", email: "owner@example.com" })],
  ["pickup review", () => pickupsForSession(jar, scope, { action: "review", id, input: { revision: 1, action: "CANCEL" } })],
  ["parcel change request review", () => requestsForSession(jar, scope, { kind: "changes", action: "review", id, input: { action: "REJECT", parcelRevision: 1, reason: "Fixture rejection" } })],
  ["company profile", async () => (await handleCompany(companyRequest({ action: "save", userId, companyId, name: "Updated company", phone: "0591234567", address: "Address", revision: 1 }))).json()],
];

for (const [name, write] of writes)
  test(`${name}: a 409 with either code returns the shared refusal; another 409 does not`, async () => {
    conflict = readOnlyBody;
    expect(await write()).toMatchObject({ refusal: readOnly });
    conflict = limitBody;
    expect(await write()).toMatchObject({ refusal: limit });
    conflict = { success: false, data: null, message: "Record changed or conflicts with an existing operation" };
    expect(await write()).not.toHaveProperty("refusal");
  });
