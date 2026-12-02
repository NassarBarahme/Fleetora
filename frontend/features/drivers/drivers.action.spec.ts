import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { readDriversForSession } from "./drivers.server";

type Jar = Parameters<typeof readDriversForSession>[0];
type Reply = {
  path: string;
  status?: number;
  body?: unknown;
  disconnect?: boolean;
};
let server: Server;
let apiUrl: string;
let replies: Reply[];
let paths: string[];
let values: Map<string, string>;
let jar: Jar;
const originalApi = process.env.FLEETORA_API_URL;
const scope = { userId: "admin", companyId: "company-a" };
const user = {
  id: "admin",
  name: "Admin",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: "company-a",
  company: { id: "company-a", name: "Company A", currency: "ILS" },
};
const driver = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Amina Driver",
  phone: "+970599000001",
  accountState: "ACTIVE",
  status: "ACTIVE",
  vehicle: null,
};
const listed = { ...driver, appActivated: true, workload: { assigned: 2, outForDelivery: 1 }, presence: "ONLINE" as const };
const query = { search: "", page: 1, pageSize: 20 };
const identity = { success: true, data: user };
const page = { items: [listed], page: 1, pageSize: 20, hasNext: false };

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    paths.push(url.pathname + url.search);
    const reply = replies.shift();
    if (
      !reply ||
      reply.path !== url.pathname ||
      request.method !== (url.pathname === "/auth/refresh" ? "POST" : "GET")
    ) {
      response.writeHead(500).end();
      return;
    }
    if (reply.disconnect) {
      request.socket.destroy();
      return;
    }
    response
      .writeHead(reply.status ?? 200, { "Content-Type": "application/json" })
      .end(JSON.stringify(reply.body));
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
  paths = [];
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
  replies = [
    { path: "/auth/session", body: identity },
    {
      path: "/drivers",
      body: { success: true, data: { companyId: scope.companyId, ...page } },
    },
  ];
});
test.afterAll(async () => {
  if (originalApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = originalApi;
  if (server?.listening)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
});
function list() {
  return readDriversForSession(jar, scope, { kind: "list", query });
}

test("returns only allowlisted driver data and never sends client company scope", async () => {
  replies[1].body = {
    success: true,
    data: {
      companyId: scope.companyId,
      ...page,
      password: "private-detail",
      items: [{ ...listed, refreshToken: "private-detail" }],
    },
  };
  expect(await list()).toEqual({ status: "list", data: page });
  const target = new URL(paths[1], "http://fixture.invalid");
  expect(Object.fromEntries(target.searchParams)).toEqual({
    page: "1",
    pageSize: "20",
  });
});
for (const role of ["PLATFORM_ADMIN", "MERCHANT", "ACCOUNTANT"]) {
  test(`denies current ${role} before driver requests`, async () => {
    replies[0].body = {
      success: true,
      data: {
        ...user,
        role,
        ...(role === "PLATFORM_ADMIN" ? { orgId: null, company: null } : {}),
      },
    };
    expect((await list()).status).toBe("forbidden");
    expect(paths).toEqual(["/auth/session"]);
  });
}
test("rejects stale submitted company/user context without using it as authority", async () => {
  expect(
    (
      await readDriversForSession(
        jar,
        { userId: "other-user", companyId: "company-b" },
        { kind: "list", query },
      )
    ).status,
  ).toBe("changed");
  expect(paths).toEqual(["/auth/session"]);
});
test("uses established rotation and keeps new cookies during a subsequent read outage", async () => {
  replies = [
    { path: "/auth/session", status: 401 },
    {
      path: "/auth/refresh",
      body: {
        success: true,
        data: {
          accessToken: "rotated-access",
          refreshToken: "rotated-refresh",
        },
      },
    },
    { path: "/auth/session", body: identity },
    { path: "/drivers", status: 503 },
  ];
  expect((await list()).status).toBe("unavailable");
  expect(values.get("fleetora_refresh")).toBe("rotated-refresh");
  expect(paths).toHaveLength(4);
});
test("denies unauthenticated requests without contacting driver persistence", async () => {
  values.clear();
  expect((await list()).status).toBe("unauthenticated");
  expect(paths).toHaveLength(0);
});
for (const [status, expected] of [
  [400, "invalid"],
  [401, "unauthenticated"],
  [403, "forbidden"],
  [503, "unavailable"],
] as const) {
  test(`maps ${status} safely without exposing upstream details`, async () => {
    replies[1] = {
      path: "/drivers",
      status,
      body: { message: "private-detail fixture-access fixture-refresh" },
    };
    const result = await list();
    expect(result.status).toBe(expected);
    expect(JSON.stringify(result)).not.toMatch(
      /private-detail|fixture-access|fixture-refresh/,
    );
    if (status === 401) expect(values.size).toBe(0);
    expect(paths).toHaveLength(2);
  });
}
for (const invalidQuery of [
  { ...query, page: 0 },
  { ...query, pageSize: 51 },
  { ...query, search: "x".repeat(101) },
]) {
  test(`rejects invalid query before transport: ${JSON.stringify(invalidQuery)}`, async () => {
    expect(
      (
        await readDriversForSession(jar, scope, {
          kind: "list",
          query: invalidQuery,
        })
      ).status,
    ).toBe("invalid");
    expect(paths).toHaveLength(0);
  });
}
test("rejects malformed and unexpected list responses rather than inventing empty data", async () => {
  replies[1].body = {
    success: true,
    data: { companyId: scope.companyId, ...page, page: 2 },
  };
  expect((await list()).status).toBe("unavailable");
});
test("handles read network failure safely and allows a separately requested retry", async () => {
  replies[1] = { path: "/drivers", disconnect: true };
  expect((await list()).status).toBe("unavailable");
  replies = [
    { path: "/auth/session", body: identity },
    {
      path: "/drivers",
      body: { success: true, data: { companyId: scope.companyId, ...page } },
    },
  ];
  expect((await list()).status).toBe("list");
});
test("loads allowlisted details and reports an unavailable record without leaking existence", async () => {
  replies[1] = {
    path: `/drivers/${driver.id}`,
    body: {
      success: true,
      data: {
        companyId: scope.companyId,
        driver: { ...driver, password: "private-detail" },
      },
    },
  };
  expect(
    await readDriversForSession(jar, scope, { kind: "detail", id: driver.id }),
  ).toEqual({ status: "detail", data: driver });
  replies = [
    { path: "/auth/session", body: identity },
    { path: `/drivers/${driver.id}`, status: 404 },
  ];
  expect(
    (await readDriversForSession(jar, scope, { kind: "detail", id: driver.id }))
      .status,
  ).toBe("not-found");
});
test("rejects invalid detail IDs before transport", async () => {
  expect(
    (
      await readDriversForSession(jar, scope, {
        kind: "detail",
        id: "../auth/session",
      })
    ).status,
  ).toBe("invalid");
  expect(paths).toHaveLength(0);
});
for (const kind of ["list", "detail"] as const) {
  test(`drops ${kind} data when backend company changes after session validation`, async () => {
    replies[1] = {
      path: kind === "list" ? "/drivers" : `/drivers/${driver.id}`,
      body: {
        success: true,
        data: { companyId: "company-b", ...page, driver: driver },
      },
    };
    const result = await readDriversForSession(
      jar,
      scope,
      kind === "list" ? { kind, query } : { kind, id: driver.id },
    );
    expect(result).toEqual({ status: "changed" });
    expect(JSON.stringify(result)).not.toContain(driver.name);
  });
}

test("rejects mismatched detail identity and unknown worker status", async () => {
  replies[1] = {
    path: `/drivers/${driver.id}`,
    body: {
      success: true,
      data: {
        companyId: scope.companyId,
        driver: { ...driver, id: "44444444-4444-4444-8444-444444444444" },
      },
    },
  };
  expect(
    await readDriversForSession(jar, scope, { kind: "detail", id: driver.id }),
  ).toEqual({ status: "unavailable" });
  replies = [
    { path: "/auth/session", body: identity },
    {
      path: "/drivers",
      body: {
        success: true,
        data: {
          companyId: scope.companyId,
          ...page,
          items: [{ ...driver, status: "AVAILABLE" }],
        },
      },
    },
  ];
  expect(await list()).toEqual({ status: "unavailable" });
});

test("preserves cookies and does not retry an uncertain refresh rejection", async () => {
  replies = [
    { path: "/auth/session", status: 401 },
    { path: "/auth/refresh", status: 403 },
  ];
  expect(await list()).toEqual({ status: "changed" });
  expect(paths).toEqual(["/auth/session", "/auth/refresh"]);
  expect(values.get("fleetora_refresh")).toBe("fixture-refresh");
});

for (const kind of ["list", "detail"] as const) {
  test(`projects assigned vehicle fields for ${kind} including saved manufacturer and model`, async () => {
    const vehicle = {
      id: "99999999-9999-4999-8999-999999999999",
      type: "VAN",
      plateNumber: "DEMO-101",
      manufacturer: "Toyota",
      model: "Corolla",
    };
    const record = {
      ...listed,
      vehicle: {
        ...vehicle,

        companyId: "private-company",
      },
    };
    replies[1] = {
      path: kind === "list" ? "/drivers" : `/drivers/${driver.id}`,
      body: {
        success: true,
        data: {
          companyId: scope.companyId,
          ...page,
          items: [record],
          driver: record,
        },
      },
    };
    const result = await readDriversForSession(
      jar,
      scope,
      kind === "list" ? { kind, query } : { kind, id: driver.id },
    );
    expect(result).toEqual(
      kind === "list"
        ? { status: "list", data: { ...page, items: [{ ...listed, vehicle }] } }
        : { status: "detail", data: { ...driver, vehicle } },
    );
  });
}
for (const vehicle of [
  { id: "invalid", type: "CAR", plateNumber: "" },
  {
    id: "99999999-9999-4999-8999-999999999999",
    type: "INVALID",
    plateNumber: "",
  },
  {
    id: "99999999-9999-4999-8999-999999999999",
    type: "CAR",
    plateNumber: null,
  },
]) {
  test(`rejects malformed assigned vehicle: ${JSON.stringify(vehicle)}`, async () => {
    replies[1].body = {
      success: true,
      data: {
        companyId: scope.companyId,
        ...page,
        items: [{ ...listed, vehicle }],
      },
    };
    expect(await list()).toEqual({ status: "unavailable" });
  });
}

test("supports an older backend that omits the additive vehicle summary", async () => {
  const { vehicle: omitted, ...legacy } = listed;
  expect(omitted).toBeNull();
  replies[1].body = {
    success: true,
    data: { companyId: scope.companyId, ...page, items: [legacy] },
  };
  expect(await list()).toEqual({ status: "list", data: page });
});

test("OD-44 sends the account-state tab and reads workload, app state and the admin presence", async () => {
  const result = await readDriversForSession(jar, scope, { kind: "list", query: { ...query, group: "NO_VEHICLE" } });
  expect(result).toEqual({ status: "list", data: page });
  expect(Object.fromEntries(new URL(paths[1], "http://fixture.invalid").searchParams)).toEqual({ page: "1", pageSize: "20", group: "NO_VEHICLE" });
});
test("OD-44 keeps rows without presence for non-admin roles and never invents one", async () => {
  const { presence: omitted, ...withoutPresence } = listed;
  expect(omitted).toBe("ONLINE");
  replies[1].body = { success: true, data: { companyId: scope.companyId, ...page, items: [withoutPresence, { ...listed, id: "55555555-5555-4555-8555-555555555555", status: "SUSPENDED", presence: null }] } };
  const result = await list();
  expect(result.status === "list" && result.data.items[0]).not.toHaveProperty("presence");
  expect(result.status === "list" && result.data.items[1].presence).toBeNull();
});
for (const [label, bad] of [
  ["missing appActivated", { appActivated: undefined }],
  ["text appActivated", { appActivated: "yes" }],
  ["missing workload", { workload: undefined }],
  ["negative workload", { workload: { assigned: -1, outForDelivery: 0 } }],
  ["fractional workload", { workload: { assigned: 1.5, outForDelivery: 0 } }],
  ["unknown presence", { presence: "AWAY" }],
] as const) {
  test(`rejects a list row with ${label}`, async () => {
    replies[1].body = { success: true, data: { companyId: scope.companyId, ...page, items: [{ ...listed, ...bad }] } };
    expect(await list()).toEqual({ status: "unavailable" });
  });
}
test("rejects an unknown tab before transport", async () => {
  const result = await readDriversForSession(jar, scope, { kind: "list", query: { ...query, group: "ONLINE" as never } });
  expect(result.status).toBe("invalid");
  expect(paths).toHaveLength(0);
});
test("UI-00 reads tab counts with the same search and rejects partial, inconsistent or foreign counts", async () => {
  const counts = { ACTIVE: 2, SUSPENDED: 1, NO_VEHICLE: 2, APP_NOT_ACTIVATED: 2 };
  replies[1] = { path: "/drivers/counts", body: { success: true, data: { companyId: scope.companyId, total: 3, counts } } };
  expect(await readDriversForSession(jar, scope, { kind: "counts", search: " احمد " })).toEqual({ status: "counts", data: { total: 3, counts } });
  expect(paths[1]).toBe(`/drivers/counts?search=${encodeURIComponent("احمد")}`);
  for (const [data, status] of [
    [{ companyId: scope.companyId, total: 3, counts: { ACTIVE: 2, SUSPENDED: 1, NO_VEHICLE: 2 } }, "unavailable"],
    [{ companyId: scope.companyId, total: 1, counts }, "unavailable"],
    [{ companyId: scope.companyId, total: 3, counts: { ...counts, SUSPENDED: -1 } }, "unavailable"],
    [{ companyId: "company-b", total: 3, counts }, "changed"],
  ] as const) {
    replies = [{ path: "/auth/session", body: identity }, { path: "/drivers/counts", body: { success: true, data } }];
    expect((await readDriversForSession(jar, scope, { kind: "counts", search: "" })).status).toBe(status);
  }
});

test("OD-44/OD-38 accepts rows and details without the live status for non-admin roles and never invents it", async () => {
  const operationsRow: Partial<typeof listed> = { ...listed };
  delete operationsRow.status;
  delete operationsRow.presence;
  replies[1].body = { success: true, data: { companyId: scope.companyId, ...page, items: [{ ...operationsRow, accountState: "SUSPENDED" }] } };
  const result = await list();
  expect(result.status).toBe("list");
  const item = result.status === "list" ? result.data.items[0] : null;
  expect(item).toMatchObject({ accountState: "SUSPENDED" });
  expect(item).not.toHaveProperty("status");
  expect(item).not.toHaveProperty("presence");
  const operationsDriver: Partial<typeof driver> = { ...driver };
  delete operationsDriver.status;
  replies = [{ path: "/auth/session", body: identity }, { path: `/drivers/${driver.id}`, body: { success: true, data: { companyId: scope.companyId, driver: operationsDriver } } }];
  const detail = await readDriversForSession(jar, scope, { kind: "detail", id: driver.id });
  expect(detail).toEqual({ status: "detail", data: operationsDriver });
});
for (const [label, accountState] of [["missing", undefined], ["unknown", "PAUSED"]] as const)
  test(`rejects a driver with ${label} account state`, async () => {
    replies[1].body = { success: true, data: { companyId: scope.companyId, ...page, items: [{ ...listed, accountState }] } };
    expect(await list()).toEqual({ status: "unavailable" });
  });
