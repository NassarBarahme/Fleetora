import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import {
  readWarehouseDetailForSession,
  readWarehousesForSession,
  writeWarehouseForSession,
} from "./warehouses.server";
import type { WarehouseQuery, WarehouseWrite } from "./warehouses.types";

type Jar = Parameters<typeof writeWarehouseForSession>[0];
type Reply = { method: string; path: string; status?: number; body?: unknown };
type Seen = {
  method: string;
  path: string;
  search: string;
  context: string | undefined;
  body: unknown;
};
let server: Server;
let apiUrl: string;
let replies: Reply[];
let seen: Seen[];
let values: Map<string, string>;
let jar: Jar;
const originalApi = process.env.FLEETORA_API_URL;
const scope = { userId: "admin", companyId: "company-a" };
const id = "33333333-3333-4333-8333-333333333333";
const user = {
  id: "admin",
  name: "Admin",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: "company-a",
  company: { id: "company-a", name: "Company A", currency: "ILS" },
};
const warehouse = {
  id,
  name: "Main Hub",
  address: "Fictional industrial zone 4",
  archived: false,
  phone: "+970 2 123 4567",
  contactName: "Lina Haddad",
  openingHours: "Sun-Thu 08:00-17:00",
  instructions: "Use gate B",
  latitude: 31.9,
  longitude: 35.2,
  heldParcels: 3,
  openPickups: 1,
};
const receipt = {
  parcelId: "66666666-6666-4666-8666-666666666666",
  trackingNumber: "FL-100234",
  kind: "AT_WAREHOUSE",
  receivedAt: "2026-12-08T09:30:00.000Z",
};
const blank = {
  phone: null,
  contactName: null,
  openingHours: null,
  instructions: null,
  latitude: null,
  longitude: null,
};
const saved = (data: Record<string, unknown> = {}) => ({
  success: true,
  data: { companyId: "company-a", warehouse, ...data },
});
const session: Reply = {
  method: "GET",
  path: "/auth/session",
  body: { success: true, data: user },
};
const query: WarehouseQuery = {
  search: "",
  status: "ACTIVE",
  page: 1,
  pageSize: 20,
};

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      seen.push({
        method: request.method ?? "",
        path: url.pathname,
        search: url.search,
        context: request.headers["x-fleetora-company-context"] as
          | string
          | undefined,
        body: raw ? JSON.parse(raw) : undefined,
      });
      const reply = replies.shift();
      if (
        !reply ||
        reply.path !== url.pathname ||
        reply.method !== request.method
      ) {
        response.writeHead(500).end();
        return;
      }
      response
        .writeHead(reply.status ?? 200, { "Content-Type": "application/json" })
        .end(JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing fixture port");
  apiUrl = `http://127.0.0.1:${address.port}`;
});
test.beforeEach(() => {
  process.env.FLEETORA_API_URL = apiUrl;
  seen = [];
  values = new Map([
    ["fleetora_access", "fixture-access"],
    ["fleetora_refresh", "fixture-refresh"],
  ]);
  jar = {
    get: (name) => {
      const value = values.get(name);
      return value === undefined ? undefined : { value };
    },
    set: (name, value) => {
      values.set(name, value);
    },
    delete: (name) => {
      values.delete(name);
    },
  };
  replies = [{ ...session }];
});
test.afterAll(async () => {
  if (originalApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = originalApi;
  if (server?.listening)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
});

test("reads the requested status page and strips unknown fields", async () => {
  replies.push({
    method: "GET",
    path: "/warehouses",
    body: {
      success: true,
      data: {
        companyId: "company-a",
        items: [{ ...warehouse, archived: true, companyId: "x", secret: "y" }],
        page: 1,
        pageSize: 20,
        hasNext: false,
      },
    },
  });
  const result = await readWarehousesForSession(jar, scope, {
    ...query,
    status: "ARCHIVED",
    search: " hub ",
  });
  expect(result).toEqual({
    status: "list",
    data: {
      items: [{ ...warehouse, archived: true }],
      page: 1,
      pageSize: 20,
      hasNext: false,
    },
  });
  expect(new URLSearchParams(seen[1].search).toString()).toBe(
    "status=ARCHIVED&page=1&pageSize=20&search=hub",
  );
});

test("treats a list from another company or the wrong status as unusable", async () => {
  for (const [data, status] of [
    [{ companyId: "company-b", items: [], page: 1, pageSize: 20, hasNext: false }, "changed"],
    [{ companyId: "company-a", items: [{ ...warehouse, archived: true }], page: 1, pageSize: 20, hasNext: false }, "unavailable"],
  ] as const) {
    replies = [{ ...session }, { method: "GET", path: "/warehouses", body: { success: true, data } }];
    expect((await readWarehousesForSession(jar, scope, query)).status).toBe(status);
  }
});

test("creates with normalized allowlisted fields and the session company context", async () => {
  replies.push({ method: "POST", path: "/warehouses", status: 201, body: saved() });
  const result = await writeWarehouseForSession(jar, scope, {
    kind: "create",
    input: {
      name: "  Main   Hub ",
      address: " Fictional  industrial zone 4 ",
      companyId: "company-b",
      archived: true,
    },
  } as unknown as WarehouseWrite);
  expect(result).toEqual({ status: "saved", data: warehouse });
  expect(seen[1]).toMatchObject({
    method: "POST",
    path: "/warehouses",
    context: "company-a",
    body: { name: "Main Hub", address: "Fictional industrial zone 4", ...blank },
  });
});

test("creates with the optional details trimmed, blanks cleared and the map pin as numbers", async () => {
  replies.push({ method: "POST", path: "/warehouses", status: 201, body: saved() });
  await writeWarehouseForSession(jar, scope, {
    kind: "create",
    input: {
      name: "Main Hub",
      address: "Fictional industrial zone 4",
      phone: "  +970  2 123 4567 ",
      contactName: " Lina   Haddad ",
      openingHours: "Sun-Thu 08:00-17:00",
      instructions: "   ",
      latitude: 31.9,
      longitude: 35.2,
    },
  });
  expect(seen[1].body).toEqual({
    name: "Main Hub",
    address: "Fictional industrial zone 4",
    phone: "+970 2 123 4567",
    contactName: "Lina Haddad",
    openingHours: "Sun-Thu 08:00-17:00",
    instructions: null,
    latitude: 31.9,
    longitude: 35.2,
  });
});

test("edits and archives through the matching endpoints", async () => {
  replies.push({ method: "PATCH", path: `/warehouses/${id}`, body: saved() });
  expect(
    (
      await writeWarehouseForSession(jar, scope, {
        kind: "edit",
        id,
        input: { name: "Main Hub", address: "Fictional road 12" },
      })
    ).status,
  ).toBe("saved");
  replies.push(
    { ...session },
    {
      method: "PUT",
      path: `/warehouses/${id}/archive`,
      body: saved({ warehouse: { ...warehouse, archived: true } }),
    },
  );
  const archived = await writeWarehouseForSession(jar, scope, {
    kind: "archive",
    id,
    archived: true,
  });
  expect(archived).toMatchObject({ status: "saved", data: { archived: true } });
  expect(
    seen
      .filter((item) => item.method !== "GET")
      .map(({ method, path, context, body }) => ({ method, path, context, body })),
  ).toEqual([
    {
      method: "PATCH",
      path: `/warehouses/${id}`,
      context: "company-a",
      body: { name: "Main Hub", address: "Fictional road 12", ...blank },
    },
    {
      method: "PUT",
      path: `/warehouses/${id}/archive`,
      context: "company-a",
      body: { archived: true },
    },
  ]);
});

for (const operation of [
  { kind: "create", input: { name: "A", address: "Fictional road 1" } },
  { kind: "create", input: { name: "Valid Name", address: "abc" } },
  { kind: "edit", id: "not-a-uuid", input: { name: "Valid", address: "Fictional road 1" } },
  { kind: "archive", id, archived: "yes" },
  { kind: "delete", id },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", phone: "1".repeat(31) } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", contactName: "x".repeat(121) } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", openingHours: "x".repeat(301) } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", instructions: "x".repeat(1001) } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: 31.9, longitude: null } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: null, longitude: 35.2 } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: 91, longitude: 35 } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: 31, longitude: -181 } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: Number.NaN, longitude: 35 } },
  { kind: "create", input: { name: "Valid Name", address: "Fictional road 1", latitude: "31.9", longitude: "35.2" } },
])
  test(`rejects invalid write before contacting the backend: ${JSON.stringify(operation).slice(0, 150)}`, async () => {
    const result = await writeWarehouseForSession(
      jar,
      scope,
      operation as unknown as WarehouseWrite,
    );
    expect(result).toEqual({ status: "invalid" });
    expect(seen).toEqual([]);
  });

test("refuses a stale scope or non company-admin session without dispatching", async () => {
  expect(
    await writeWarehouseForSession(
      jar,
      { userId: "admin", companyId: "company-b" },
      { kind: "archive", id, archived: true },
    ),
  ).toEqual({ status: "changed" });
  replies = [{ ...session, body: { success: true, data: { ...user, role: "MERCHANT" } } }];
  expect(
    await writeWarehouseForSession(jar, scope, { kind: "archive", id, archived: true }),
  ).toEqual({ status: "forbidden" });
  expect(seen.map((item) => item.path)).toEqual(["/auth/session", "/auth/session"]);
});

test("reads the details, counts and pin of each warehouse", async () => {
  replies.push({
    method: "GET",
    path: "/warehouses",
    body: {
      success: true,
      data: { companyId: "company-a", items: [warehouse], page: 1, pageSize: 20, hasNext: false },
    },
  });
  const result = await readWarehousesForSession(jar, scope, query);
  expect(result).toMatchObject({ status: "list", data: { items: [warehouse] } });
});

test("treats a warehouse without its counts or with a malformed pin as unusable", async () => {
  const withoutCounts = { ...warehouse, heldParcels: undefined };
  for (const item of [
    withoutCounts,
    { ...warehouse, openPickups: -1 },
    { ...warehouse, heldParcels: 1.5 },
    { ...warehouse, latitude: 31.9, longitude: null },
    { ...warehouse, latitude: 120, longitude: 35 },
    { ...warehouse, phone: 5 },
  ]) {
    replies = [
      { ...session },
      {
        method: "GET",
        path: "/warehouses",
        body: { success: true, data: { companyId: "company-a", items: [item], page: 1, pageSize: 20, hasNext: false } },
      },
    ];
    expect((await readWarehousesForSession(jar, scope, query)).status).toBe("unavailable");
  }
});

test("reads one warehouse with its recent receipts", async () => {
  replies.push({
    method: "GET",
    path: `/warehouses/${id}`,
    body: { success: true, data: { companyId: "company-a", warehouse, receipts: [receipt, { ...receipt, trackingNumber: null, kind: "RETURNED_TO_WAREHOUSE" }], extra: "x" } },
  });
  expect(await readWarehouseDetailForSession(jar, scope, { id })).toEqual({
    status: "detail",
    data: {
      warehouse,
      receipts: [receipt, { ...receipt, trackingNumber: null, kind: "RETURNED_TO_WAREHOUSE" }],
    },
  });
  expect(seen[1]).toMatchObject({ method: "GET", path: `/warehouses/${id}` });
});

test("maps detail read failures and refuses another company, a bad id or an unusable receipt", async () => {
  expect(await readWarehouseDetailForSession(jar, scope, { id: "not-a-uuid" })).toEqual({ status: "invalid" });
  const path = `/warehouses/${id}`;
  const cases: [Reply, string][] = [
    [{ method: "GET", path, status: 404 }, "not-found"],
    [{ method: "GET", path, status: 403 }, "forbidden"],
    [{ method: "GET", path, status: 500 }, "unavailable"],
    [{ method: "GET", path, body: { success: true, data: { companyId: "company-b", warehouse, receipts: [] } } }, "changed"],
    [{ method: "GET", path, body: { success: true, data: { companyId: "company-a", warehouse: { ...warehouse, id: "44444444-4444-4444-8444-444444444444" }, receipts: [] } } }, "unavailable"],
    [{ method: "GET", path, body: { success: true, data: { companyId: "company-a", warehouse, receipts: [{ ...receipt, parcelId: "x" }] } } }, "unavailable"],
    [{ method: "GET", path, body: { success: true, data: { companyId: "company-a", warehouse, receipts: [{ ...receipt, kind: "DELIVERED" }] } } }, "unavailable"],
    [{ method: "GET", path, body: { success: true, data: { companyId: "company-a", warehouse } } }, "unavailable"],
  ];
  for (const [reply, status] of cases) {
    replies = [{ ...session }, reply];
    expect((await readWarehouseDetailForSession(jar, scope, { id })).status).toBe(status);
  }
});

// OD-204: operations and warehouse staff read; only the administrator writes.
for (const role of ["OPERATIONS", "WAREHOUSE"]) {
  test(`lets ${role} read the list and one warehouse but never write`, async () => {
    const staff = { ...session, body: { success: true, data: { ...user, role } } };
    replies = [
      staff,
      { method: "GET", path: "/warehouses", body: { success: true, data: { companyId: "company-a", items: [warehouse], page: 1, pageSize: 20, hasNext: false } } },
    ];
    expect((await readWarehousesForSession(jar, scope, query)).status).toBe("list");
    replies = [
      staff,
      { method: "GET", path: `/warehouses/${id}`, body: { success: true, data: { companyId: "company-a", warehouse, receipts: [] } } },
    ];
    expect((await readWarehouseDetailForSession(jar, scope, { id })).status).toBe("detail");
    seen = [];
    replies = [staff];
    expect(await writeWarehouseForSession(jar, scope, { kind: "archive", id, archived: true })).toEqual({ status: "forbidden" });
    expect(seen.map((item) => item.method + " " + item.path)).toEqual(["GET /auth/session"]);
  });
}

test("denies the accountant and merchants the warehouse reads", async () => {
  for (const role of ["ACCOUNTANT", "MERCHANT"]) {
    replies = [{ ...session, body: { success: true, data: { ...user, role } } }];
    expect((await readWarehousesForSession(jar, scope, query)).status).toBe("forbidden");
    replies = [{ ...session, body: { success: true, data: { ...user, role } } }];
    expect((await readWarehouseDetailForSession(jar, scope, { id })).status).toBe("forbidden");
  }
});

// OD-202: the archive refusal carries the blocking pickups so the screen can link to them.
test("returns the blocking pickups with an archive conflict, and nothing from a plain conflict", async () => {
  const path = `/warehouses/${id}/archive`;
  const pickups = [{ id: "88888888-8888-4888-8888-888888888888", status: "CONFIRMED", merchantName: "Fictional Shop" }];
  replies = [
    { ...session },
    { method: "PUT", path, status: 409, body: { success: false, message: "Warehouse has open pickup requests", code: "WAREHOUSE_OPEN_PICKUPS", details: { pickups, total: 1 } } },
  ];
  expect(await writeWarehouseForSession(jar, scope, { kind: "archive", id, archived: true })).toEqual({
    status: "conflict",
    blocking: { pickups, total: 1 },
  });
  replies = [{ ...session }, { method: "PUT", path, status: 409, body: { success: false, message: "x" } }];
  expect(await writeWarehouseForSession(jar, scope, { kind: "archive", id, archived: true })).toEqual({ status: "conflict" });
  replies = [
    { ...session },
    { method: "PUT", path, status: 409, body: { success: false, code: "WAREHOUSE_OPEN_PICKUPS", details: { pickups: [{ id: "bad", status: "CONFIRMED", merchantName: "S" }], total: 1 } } },
  ];
  expect(await writeWarehouseForSession(jar, scope, { kind: "archive", id, archived: true })).toEqual({ status: "conflict" });
});

// OD-201: a taken name is its own conflict, so the form can say so next to the name.
test("flags a duplicate name on create and edit", async () => {
  const taken = { success: false, message: "A warehouse with this name already exists", code: "WAREHOUSE_NAME_TAKEN" };
  replies.push({ method: "POST", path: "/warehouses", status: 409, body: taken });
  expect(await writeWarehouseForSession(jar, scope, { kind: "create", input: { name: "Main Hub", address: "Fictional road 1" } })).toEqual({ status: "conflict", duplicateName: true });
  replies = [{ ...session }, { method: "PATCH", path: `/warehouses/${id}`, status: 409, body: taken }];
  expect(await writeWarehouseForSession(jar, scope, { kind: "edit", id, input: { name: "Main Hub", address: "Fictional road 1" } })).toEqual({ status: "conflict", duplicateName: true });
});

test("maps backend failures and mismatched responses", async () => {
  const path = `/warehouses/${id}/archive`;
  const cases: [Reply, string][] = [
    [{ method: "PUT", path, status: 404 }, "not-found"],
    [{ method: "PUT", path, status: 409 }, "conflict"],
    [{ method: "PUT", path, status: 403 }, "forbidden"],
    [{ method: "PUT", path, status: 400 }, "invalid"],
    [{ method: "PUT", path, status: 500 }, "uncertain"],
    [{ method: "PUT", path, body: saved({ companyId: "company-b" }) }, "changed"],
    [
      {
        method: "PUT",
        path,
        body: saved({
          warehouse: { ...warehouse, id: "44444444-4444-4444-8444-444444444444" },
        }),
      },
      "uncertain",
    ],
  ];
  for (const [reply, status] of cases) {
    replies = [{ ...session }, reply];
    const result = await writeWarehouseForSession(jar, scope, {
      kind: "archive",
      id,
      archived: true,
    });
    expect(result.status).toBe(status);
  }
});
