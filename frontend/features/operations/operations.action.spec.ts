import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { operationsForSession } from "./operations.server";
import type { Operation } from "./operations-contract";
const company = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const parcelId = "10000000-0000-4000-8000-000000000003";
const scope = { userId, companyId: company };
let backend: Server;
let oldApi: string | undefined;
let role: string;
let sessionCompany: string;
let responseCompany: string;
let status: number;
let validationMessages: string[] | null = null;
let disconnect: boolean;
let sessionStatus: number;
let lookupSelected: Record<string, unknown> | null;
let errorBody: unknown = null;
let requests: {
  path: string;
  search?: string;
  method: string;
  context: string | undefined;
  body: unknown;
}[];
const jar = {
  get: (key: string) =>
    key.includes("access") ? { value: "fixture-access" } : undefined,
  set() {},
  delete() {},
};
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  backend = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    const path = url.pathname;
    requests.push({
      path,
      search: url.search,
      method: req.method ?? "",
      context:
        typeof req.headers["x-fleetora-company-context"] === "string"
          ? req.headers["x-fleetora-company-context"]
          : undefined,
      body: body ? JSON.parse(body) : null,
    });
    if (path === "/auth/session")
      return res
        .writeHead(sessionStatus, { "Content-Type": "application/json" })
        .end(
          JSON.stringify({
            success: true,
            data: {
              id: userId,
              name: "Fixture",
              email: null,
              role,
              orgId: role === "PLATFORM_ADMIN" ? null : sessionCompany,
              company:
                role === "PLATFORM_ADMIN"
                  ? null
                  : { id: sessionCompany, name: "Fixture company" , currency: "ILS" },
            },
          }),
        );
    if (disconnect) {
      req.socket.destroy();
      return;
    }
    if (errorBody) return res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(errorBody));
    if (validationMessages) return res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ message: validationMessages }));
    return res.writeHead(status, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        success: true,
        data: {
          companyId: responseCompany,
          items: [],
          selected: lookupSelected,
          page: 1,
          pageSize: 25,
          hasNext: false,
          parcel: { id: parcelId },
          password: "private",
        },
      }),
    );
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture address unavailable");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = oldApi;
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(() => {
  validationMessages = null;
  role = "COMPANY_ADMIN";
  sessionCompany = company;
  responseCompany = company;
  status = 200;
  sessionStatus = 200;
  disconnect = false;
  requests = [];
  lookupSelected = null;
  errorBody = null;
});
test("parcel backend 400 returns safe field errors for recognized validation messages", async () => {
  validationMessages = ["recipientPhone private diagnostic", "secondaryPhone must be a phone", "pricingVersion must be longer", "companyId private diagnostic"];
  expect(await operationsForSession(jar, scope, { resource: "parcels", action: "create", input: { recipientPhone: "+000000009" } })).toEqual({ status: "invalid", fieldErrors: { recipientPhone: "phone", secondaryPhone: "phone", pricingVersion: "quote" } });
});
test("OD-13/BR-093: forwards the ACTIVE merchant filter for operational pickers", async () => {
  const result = await operationsForSession(jar, scope, {
    resource: "merchants",
    query: { activationStatus: "ACTIVE", page: "1", pageSize: "25" },
  });
  expect(result.status).toBe("ready");
  const request = requests.find((entry) => entry.path === "/merchants/business");
  expect(request?.search).toContain("activationStatus=ACTIVE");
  expect(request?.context).toBe(company);
});

test("reads scoped allowlisted pages with trusted company context", async () => {
  const result = await operationsForSession(jar, scope, {
    resource: "parcels",
    query: { page: "1", pageSize: "25" },
  });
  expect(result).toEqual({
    status: "ready",
    data: {
      kind: "page",
      data: { items: [], page: 1, pageSize: 25, hasNext: false },
    },
  });
  expect(requests[1]).toMatchObject({
    path: "/parcels",
    method: "GET",
    context: company,
  });
  expect(JSON.stringify(result)).not.toContain("private");
});
for (const denied of ["PLATFORM_ADMIN", "MERCHANT"])
  test(`rejects ${denied} before a tenant operation`, async () => {
    role = denied;
    expect(
      await operationsForSession(jar, scope, { resource: "parcels" }),
    ).toEqual({ status: "forbidden" });
    expect(requests).toHaveLength(1);
  });
test("accountant can request a financial directory through existing session", async () => {
  role = "ACCOUNTANT";
  expect(
    (await operationsForSession(jar, scope, { resource: "collections" }))
      .status,
  ).toBe("ready");
});
test("changed company prevents dispatch and foreign responses never reach the client", async () => {
  sessionCompany = "20000000-0000-4000-8000-000000000001";
  expect(
    await operationsForSession(jar, scope, { resource: "parcels" }),
  ).toEqual({ status: "changed" });
  expect(requests).toHaveLength(1);
  sessionCompany = company;
  responseCompany = "foreign";
  expect(
    await operationsForSession(jar, scope, { resource: "parcels" }),
  ).toEqual({ status: "changed" });
});
test("request identifiers cannot escape allowlisted endpoint paths", async () => {
  expect(
    await operationsForSession(jar, scope, {
      resource: "parcels",
      id: "../users",
    }),
  ).toEqual({ status: "invalid" });
  expect(requests).toHaveLength(0);
});
test("financial posts strip client tenant ownership and preserve their idempotency key", async () => {
  const operation: Operation = {
    resource: "collections",
    action: "create",
    input: {
      parcelId,
      amount: "10.00",
      method: "CASH",
      idempotencyKey: "fixture-request-key",
      companyId: "foreign",
      confirmedBy: "foreign",
    },
  };
  await operationsForSession(jar, scope, operation);
  expect(requests[1]).toMatchObject({
    path: "/collections",
    method: "POST",
    body: {
      parcelId,
      amount: "10.00",
      method: "CASH",
      idempotencyKey: "fixture-request-key",
    },
    context: company,
  });
  expect(requests[1].body).not.toHaveProperty("companyId");
  expect(requests).toHaveLength(2);
});
test("uncertain writes are dispatched once and never automatically retried", async () => {
  disconnect = true;
  expect(
    await operationsForSession(jar, scope, {
      resource: "parcels",
      id: parcelId,
      action: "transition",
      input: { revision: 1, status: "DELIVERED" },
    }),
  ).toEqual({ status: "uncertain" });
  expect(requests).toHaveLength(2);
});
for (const [code, expected] of [
  [400, "invalid"],
  [403, "forbidden"],
  [404, "not-found"],
  [409, "conflict"],
  [503, "unavailable"],
] as const)
  test(`maps ${code} to a safe localized client result`, async () => {
    status = code;
    expect(
      await operationsForSession(jar, scope, { resource: "parcels" }),
    ).toEqual({ status: expected });
  });
test("session service failure never dispatches an operational request", async () => {
  sessionStatus = 503;
  expect(
    await operationsForSession(jar, scope, { resource: "parcels" }),
  ).toEqual({ status: "unavailable" });
  expect(requests).toHaveLength(1);
});

test("staff parcel create sends only zone pricing fields, never a typed fee or free city", async () => {
  await operationsForSession(jar, scope, {
    resource: "parcels",
    action: "create",
    input: {
      merchantId: parcelId,
      zoneId: parcelId,
      finalCustomerAmount: "150.00",
      pricingVersion: "c".repeat(64),
      collectionMode: "COD",
      recipientName: "Fixture recipient",
      recipientPhone: "+000000000",
      destination: "Fixture destination",
      description: "Fixture goods",
      pieces: 1,
      codAmount: "999.00",
      city: "Typed city",
      deliveryFee: "1.00",
    },
  });
  expect(requests[1]).toMatchObject({
    path: "/parcels",
    method: "POST",
    body: {
      zoneId: parcelId,
      finalCustomerAmount: "150.00",
      pricingVersion: "c".repeat(64),
      collectionMode: "COD",
    },
  });
  for (const field of ["codAmount", "city", "deliveryFee"])
    expect(requests[1].body).not.toHaveProperty(field);
});
test("receiving a parcel forwards the chosen warehouse with the transition", async () => {
  await operationsForSession(jar, scope, {
    resource: "parcels",
    id: parcelId,
    action: "transition",
    input: { revision: 1, status: "RECEIVED_FROM_MERCHANT", warehouseId: parcelId },
  });
  expect(requests[1]).toMatchObject({
    path: `/parcels/${parcelId}/transition`,
    body: { revision: 1, status: "RECEIVED_FROM_MERCHANT", warehouseId: parcelId },
  });
});
test("lookups can ask for collectable parcels and eligible drivers only", async () => {
  await operationsForSession(jar, scope, {
    resource: "parcels",
    query: { collectable: "true", page: "1", pageSize: "25" },
  });
  await operationsForSession(jar, scope, {
    resource: "drivers",
    query: { active: "true", page: "1", pageSize: "25" },
  });
  expect(requests[1].search).toContain("collectable=true");
  expect(requests[3].search).toContain("active=true");
  expect(
    await operationsForSession(jar, scope, {
      resource: "parcels",
      query: { includeLegacyPricing: "true" },
    }),
  ).toEqual({ status: "invalid" });
});

test("shared combobox lookup forwards server search and selected ID without tenant input", async () => {
  const result = await operationsForSession(jar, scope, { resource: "lookups", query: { kind: "merchants", search: "احمد", activationStatus: "ACTIVE", selected: parcelId } });
  expect(result).toEqual({ status: "ready", data: { kind: "lookups", items: [], selected: null } });
  const url = new URL(requests[1].search ?? "", "http://fixture.invalid");
  expect(url.searchParams.get("search")).toBe("احمد");
  expect(url.searchParams.get("selected")).toBe(parcelId);
  expect(requests[1].path).toBe("/operation-lookups");
  expect(await operationsForSession(jar, scope, { resource: "lookups", query: { kind: "merchants", companyId: "other" } })).toEqual({ status: "invalid" });
});
test("shared combobox refuses foreign selected records and changed sessions", async () => {
  lookupSelected = { id: parcelId, label: "Other company", detail: "", companyId: "other" };
  expect(await operationsForSession(jar, scope, { resource: "lookups", query: { kind: "merchants" } })).toEqual({ status: "unavailable" });
  sessionCompany = "other";
  requests = [];
  expect(await operationsForSession(jar, scope, { resource: "lookups", query: { kind: "merchants" } })).toEqual({ status: "changed" });
  expect(requests).toHaveLength(1);
});

test("OD-156 staff COD delivery forwards the collection with the transition and nothing else", async () => {
  await operationsForSession(jar, scope, {
    resource: "parcels",
    id: parcelId,
    action: "transition",
    input: {
      revision: 3,
      status: "DELIVERED",
      amount: "100.00",
      currency: "ILS",
      method: "BANK_TRANSFER",
      note: "Paid at the door",
      idempotencyKey: "fixture-delivery-key-0001",
      companyId: "foreign",
      collectedBy: "foreign",
    },
  });
  expect(requests[1]).toMatchObject({ path: `/parcels/${parcelId}/transition`, method: "POST", context: company });
  expect(requests[1].body).toEqual({
    revision: 3,
    status: "DELIVERED",
    amount: "100.00",
    currency: "ILS",
    method: "BANK_TRANSFER",
    note: "Paid at the door",
    idempotencyKey: "fixture-delivery-key-0001",
  });
});
for (const code of ["AMOUNT_MISMATCH", "COLLECTION_EXISTS", "IDEMPOTENCY_KEY_REUSED", "COD_REQUIRED"] as const)
  test(`OD-156 a ${code} conflict keeps its code for the delivery dialog`, async () => {
    status = 409;
    errorBody = { success: false, statusCode: 409, code, message: "fixture", details: { amountToCollect: "100.00", currency: "ILS" } };
    expect(
      await operationsForSession(jar, scope, {
        resource: "parcels",
        id: parcelId,
        action: "transition",
        input: { revision: 3, status: "DELIVERED" },
      }),
    ).toEqual({ status: "conflict", code });
  });
test("OD-156 unknown conflict codes and company refusals are never read as delivery codes", async () => {
  status = 409;
  errorBody = { success: false, statusCode: 409, code: "SOMETHING_ELSE", message: "fixture" };
  const transition: Operation = { resource: "parcels", id: parcelId, action: "transition", input: { revision: 3, status: "DELIVERED" } };
  expect(await operationsForSession(jar, scope, transition)).toEqual({ status: "conflict" });
  errorBody = { success: false, statusCode: 409, code: "SUBSCRIPTION_READ_ONLY", message: "fixture" };
  expect(await operationsForSession(jar, scope, transition)).not.toHaveProperty("code");
  errorBody = { success: false, statusCode: 409, code: "COD_REQUIRED", message: "fixture" };
  expect(await operationsForSession(jar, scope, { resource: "collections", action: "create", input: { parcelId } })).toEqual({ status: "conflict" });
});
