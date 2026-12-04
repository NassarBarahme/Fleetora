import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { subscriptionReadOnlyFrom } from "@/lib/api/subscription-read-only";
import { readOnlyRefusal } from "@/lib/subscription-copy";
import { translate, type Locale } from "@/lib/i18n";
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
const t = (locale: Locale) => (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) => translate(locale, key, values);
let backend: Server;
let oldApi: string | undefined;
let conflict: Record<string, unknown>;

/** OD-98: the company-audience refusal (dates) and the merchant-audience refusal (generic, no details). */
const companyBody = {
  success: false,
  data: null,
  message: "Your company's subscription ended on 2026-11-01 and is read-only since 2026-11-09.",
  code: "SUBSCRIPTION_READ_ONLY",
  details: { endedOn: "2026-11-01", readOnlySince: "2026-11-09" },
  timestamp: "2026-12-03T00:00:00Z",
};
const merchantBody = {
  success: false,
  data: null,
  message: "The company cannot accept this change right now — please contact the company",
  code: "SUBSCRIPTION_READ_ONLY",
  timestamp: "2026-12-03T00:00:00Z",
};
const readOnly = { endedOn: "2026-11-01", readOnlySince: "2026-11-09" };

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

test("OD-98: recognizes only a SUBSCRIPTION_READ_ONLY body; dates only when both are calendar days", () => {
  expect(subscriptionReadOnlyFrom(companyBody)).toEqual(readOnly);
  expect(subscriptionReadOnlyFrom(merchantBody)).toEqual({ endedOn: null, readOnlySince: null });
  expect(subscriptionReadOnlyFrom({ ...companyBody, details: { endedOn: "2026-11-01" } })).toEqual({ endedOn: null, readOnlySince: null });
  expect(subscriptionReadOnlyFrom({ ...companyBody, details: { endedOn: "yesterday", readOnlySince: "2026-11-09" } })).toEqual({ endedOn: null, readOnlySince: null });
  expect(subscriptionReadOnlyFrom({ ...companyBody, code: "PLAN_LIMIT_REACHED" })).toBeNull();
  expect(subscriptionReadOnlyFrom({ message: "Record changed" })).toBeNull();
  expect(subscriptionReadOnlyFrom(null)).toBeNull();
});

test("OD-98: company users read both dates (dd/MM/yyyy) and whom to contact; others get the generic message", () => {
  expect(readOnlyRefusal(readOnly, "en", t("en"))).toBe(
    "Your company's subscription ended on 01/11/2026 and is read-only since 09/11/2026. Existing parcels, collections and settlements continue; new records cannot be added. Contact the Fleetora platform team to renew the plan.",
  );
  expect(readOnlyRefusal(readOnly, "ar", t("ar"))).toBe(
    "انتهى اشتراك شركتك في 01/11/2026 وأصبحت للقراءة فقط منذ 09/11/2026. تستمر الطرود والتحصيلات والتسويات الحالية، ولا يمكن إضافة سجلات جديدة. تواصل مع فريق منصة Fleetora لتجديد الباقة.",
  );
  const generic = { endedOn: null, readOnlySince: null };
  expect(readOnlyRefusal(generic, "en", t("en"))).toBe("The company cannot accept this change right now — please contact the company");
  expect(readOnlyRefusal(generic, "ar", t("ar"))).toBe("لا تستطيع الشركة قبول هذا التغيير حاليًا — يرجى التواصل مع الشركة");
});

test("OD-97/OD-98: parcel and merchant writes (create and edit) carry the read-only refusal; other conflicts stay generic", async () => {
  conflict = companyBody;
  const parcel = {
    merchantId: memberId, zoneId: memberId, finalCustomerAmount: "150.00", pricingVersion: "c".repeat(64), collectionMode: "COD",
    recipientName: "Fixture recipient", recipientPhone: "+000000000", destination: "Fixture destination", description: "Fixture goods", pieces: 1,
  };
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly } });
  conflict = merchantBody;
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly: { endedOn: null, readOnlySince: null } } });
  conflict = { success: false, data: null, message: "Record changed or conflicts with an existing operation" };
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: parcel })).toEqual({ status: "conflict" });
});

test("OD-98: a driver create carries the refusal and keeps the session (409, not a sign-out)", async () => {
  conflict = companyBody;
  expect(await writeDriverForSession(jar, scope, { kind: "create", input: { name: "Amina Driver", phone: "+970599000001" } }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly } });
});

test("OD-97/OD-98: staff invitation, role change and reactivation carry the refusal", async () => {
  conflict = companyBody;
  expect(await writeStaffForSession(jar, scope, { action: "issue", email: "accountant@example.com", role: "ACCOUNTANT" }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly } });
  expect(await writeStaffForSession(jar, scope, { action: "setRole", id: memberId, role: "OPERATIONS" }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly } });
  expect(await writeStaffForSession(jar, scope, { action: "setActive", id: memberId, active: true }))
    .toEqual({ status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly } });
});
