import { typeWithoutNavigation } from "@/tests/focus-retention";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import type { SessionUser } from "@/lib/auth/session.types";
import type { Warehouse } from "./warehouses.types";

const admin: SessionUser = {
  id: "warehouse-admin",
  name: "Warehouse Admin",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: "company-a",
  company: { id: "company-a", name: "Warehouse Logistics", currency: "ILS" },
};
const hub: Warehouse = {
  id: "33333333-3333-4333-8333-333333333333",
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
const receipts = [
  { parcelId: "77777777-7777-4777-8777-777777777777", trackingNumber: "FL-100234", kind: "AT_WAREHOUSE", receivedAt: "2026-12-08T09:30:00.000Z" },
];
const blockingPickup = { id: "88888888-8888-4888-8888-888888888888", status: "CONFIRMED", merchantName: "Fictional Shop" };
let server: Server;
let user: SessionUser;
let store: Warehouse[];
let openPickups: boolean;
let writes: {
  method: string;
  path: string;
  context: string | string[] | undefined;
  body: Record<string, unknown>;
}[];

function reply(
  response: import("node:http").ServerResponse,
  status: number,
  body: unknown,
) {
  response.writeHead(status).end(JSON.stringify(body));
}

test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/auth/session")
      return reply(response, 200, { success: true, data: user });
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    if (!url.pathname.startsWith("/warehouses")) return reply(response, 500, {});
    if (request.method === "GET" && url.pathname !== "/warehouses") {
      const found = store.find((item) => item.id === url.pathname.split("/")[2]);
      if (!found) return reply(response, 404, { message: "missing" });
      return reply(response, 200, {
        success: true,
        data: { companyId: user.orgId, warehouse: found, receipts },
      });
    }
    if (request.method === "GET") {
      const archived = url.searchParams.get("status") === "ARCHIVED";
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      return reply(response, 200, {
        success: true,
        data: {
          companyId: user.orgId,
          items: store.filter(
            (item) =>
              item.archived === archived &&
              `${item.name} ${item.address}`.toLowerCase().includes(search),
          ),
          page: Number(url.searchParams.get("page") ?? 1),
          pageSize: 20,
          hasNext: false,
        },
      });
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    writes.push({
      method: request.method ?? "",
      path: url.pathname,
      context: request.headers["x-fleetora-company-context"],
      body,
    });
    const id = url.pathname.split("/")[2];
    let record: Warehouse | undefined;
    if (request.method === "POST") {
      if (store.some((item) => item.name.toLowerCase() === String(body.name).toLowerCase()))
        return reply(response, 409, { message: "A warehouse with this name already exists", code: "WAREHOUSE_NAME_TAKEN" });
      record = {
        ...hub,
        id: "66666666-6666-4666-8666-666666666666",
        name: String(body.name),
        address: String(body.address),
        phone: (body.phone as string | null) ?? null,
        contactName: (body.contactName as string | null) ?? null,
        openingHours: (body.openingHours as string | null) ?? null,
        instructions: (body.instructions as string | null) ?? null,
        latitude: (body.latitude as number | null) ?? null,
        longitude: (body.longitude as number | null) ?? null,
        heldParcels: 0,
        openPickups: 0,
      };
      store.push(record);
    } else {
      const index = store.findIndex((item) => item.id === id);
      if (index < 0) return reply(response, 404, { message: "missing" });
      if (request.method === "PUT" && body.archived && openPickups)
        return reply(response, 409, {
          success: false,
          message: "Warehouse has open pickup requests",
          code: "WAREHOUSE_OPEN_PICKUPS",
          details: { pickups: [blockingPickup], total: 1 },
        });
      store[index] =
        request.method === "PATCH"
          ? { ...store[index], name: String(body.name), address: String(body.address), phone: (body.phone as string | null) ?? null }
          : { ...store[index], archived: Boolean(body.archived) };
      record = store[index];
    }
    reply(response, request.method === "POST" ? 201 : 200, {
      success: true,
      data: { companyId: user.orgId, warehouse: record },
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(3101, "127.0.0.1", resolve);
  });
});
test.beforeEach(async ({ context }) => {
  user = admin;
  store = [{ ...hub }];
  openPickups = false;
  writes = [];
  await context.addCookies(
    ["fleetora_access", "fleetora_refresh"].map((name) => ({
      name,
      value: `fixture-${name}`,
      url: "http://localhost:3100",
      httpOnly: true,
    })),
  );
});
test.afterAll(async () => {
  if (server?.listening)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
});

async function directory(page: Page, path = "/app/warehouses") {
  await page.goto(path);
  await expect(
    page.getByRole("heading", { level: 2, name: "Warehouses" }),
  ).toBeVisible();
}
const card = (page: Page, name: string) =>
  page.getByRole("article", { name });

test("lists active warehouses and is reachable from the navigation", async ({ page }) => {
  await directory(page);
  await expect(
    page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Warehouses" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(card(page, "Main Hub")).toContainText("Fictional industrial zone 4");
  await expect(
    page.getByRole("link", { name: "Active" }),
  ).toHaveAttribute("aria-current", "page");
});

test("adds a warehouse with validation feedback and the company context", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Add warehouse" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add warehouse" });
  await expect(dialog.getByLabel("Warehouse name")).toBeFocused();
  await dialog.getByLabel("Warehouse name").fill("N");
  await dialog.getByLabel("Address").fill("Fictional north road 2");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Check the warehouse details and map pin, then try again.",
  );
  expect(writes).toEqual([]);
  await dialog.getByLabel("Warehouse name").fill("  North   Depot ");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, "North Depot")).toBeVisible();
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/warehouses",
      context: "company-a",
      body: { name: "North Depot", address: "Fictional north road 2" },
    },
  ]);
});

test("edits an existing warehouse", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Edit Main Hub" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit warehouse" });
  await expect(dialog.getByLabel("Address")).toHaveValue(hub.address);
  await dialog.getByLabel("Warehouse name").fill("Central Hub");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, "Central Hub")).toBeVisible();
  expect(writes[0]).toMatchObject({
    method: "PATCH",
    path: `/warehouses/${hub.id}`,
    body: expect.objectContaining({ name: "Central Hub", address: hub.address }),
  });
});

test("explains why a warehouse with open pickups cannot be archived", async ({ page }) => {
  openPickups = true;
  await directory(page);
  await page.getByRole("button", { name: "Archive Main Hub" }).click();
  await page.getByRole("button", { name: "Confirm archive" }).click();
  const alert = card(page, "Main Hub").getByRole("alert");
  await expect(alert).toContainText(
    "This warehouse has open pickup requests. Complete or cancel them before archiving.",
  );
  // OD-202: the blocking pickups are listed, each linking to the pickups page.
  const link = alert.getByRole("link", { name: /Fictional Shop/ });
  await expect(link).toHaveAttribute("href", "/app/pickups?status=CONFIRMED");
  await expect(card(page, "Main Hub")).toBeVisible();
});

test("shows the counts and contact details on each card and links to the details", async ({ page }) => {
  await directory(page);
  const main = card(page, "Main Hub");
  await expect(main).toContainText("Parcels held");
  await expect(main.getByText("3", { exact: true })).toBeVisible();
  await expect(main).toContainText("Open pickups");
  await expect(main).toContainText("+970 2 123 4567");
  await expect(main).toContainText("Lina Haddad");
  await expect(main).toContainText("Sun-Thu 08:00-17:00");
  await expect(main.getByRole("link", { name: "View details" })).toHaveAttribute(
    "href",
    `/app/warehouses/${hub.id}`,
  );
});

test("adds a warehouse with contact details, hours, instructions and a map pin", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Add warehouse" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add warehouse" });
  await dialog.getByLabel("Warehouse name").fill("North Depot");
  await dialog.getByLabel("Address").fill("Fictional north road 2");
  await dialog.getByLabel("Phone").fill("+970 9 555 0100");
  await dialog.getByLabel("Contact person").fill("Omar Saleh");
  await dialog.getByLabel("Opening hours").fill("Daily 09:00-18:00");
  await dialog.getByLabel("Instructions").fill("Ring the bell");
  await dialog.getByLabel("Latitude").fill("32.2211");
  await dialog.getByLabel("Longitude").fill("35.2544");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(page.getByRole("status")).toHaveText("Warehouse changes saved.");
  expect(writes[0]).toMatchObject({
    method: "POST",
    body: {
      name: "North Depot",
      phone: "+970 9 555 0100",
      contactName: "Omar Saleh",
      openingHours: "Daily 09:00-18:00",
      instructions: "Ring the bell",
      latitude: 32.2211,
      longitude: 35.2544,
    },
  });
});

test("refuses a half map pin and an out-of-range coordinate before sending", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Add warehouse" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add warehouse" });
  await dialog.getByLabel("Warehouse name").fill("North Depot");
  await dialog.getByLabel("Address").fill("Fictional north road 2");
  await dialog.getByLabel("Latitude").fill("32.2");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(dialog.getByText("Enter both coordinates or leave both empty.")).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("Check the warehouse details and map pin, then try again.");
  await dialog.getByLabel("Longitude").fill("500");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(dialog.getByText("Use a value from -180 to 180.")).toBeVisible();
  expect(writes).toEqual([]);
});

test("tells the administrator a warehouse name is already taken", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Add warehouse" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add warehouse" });
  await dialog.getByLabel("Warehouse name").fill("  main   HUB ");
  await dialog.getByLabel("Address").fill("Fictional north road 2");
  await dialog.getByRole("button", { name: "Add warehouse" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "A warehouse with this name already exists. Choose a different name.",
  );
});

// OD-204: operations and warehouse staff read the page; nothing on it writes.
for (const role of ["OPERATIONS", "WAREHOUSE"] as const)
  test(`shows ${role} a read-only warehouse list with no write buttons`, async ({ page }) => {
    user = { ...admin, role };
    await directory(page);
    const main = card(page, "Main Hub");
    await expect(main).toContainText("Lina Haddad");
    await expect(main.getByRole("link", { name: "View details" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add warehouse" })).toHaveCount(0);
    await expect(main.getByRole("button", { name: /^(Edit|Archive)/ })).toHaveCount(0);
    expect(writes).toEqual([]);
  });

test("shows the warehouse details with counts and recent receipts linked to the parcels", async ({ page }) => {
  await page.goto(`/app/warehouses/${hub.id}`);
  await expect(page.getByRole("heading", { level: 2, name: "Main Hub" })).toBeVisible();
  await expect(page.getByText("Use gate B")).toBeVisible();
  await expect(page.getByText("Sun-Thu 08:00-17:00")).toBeVisible();
  await expect(page.getByText("Parcels held")).toBeVisible();
  const receipt = page.getByRole("link", { name: "FL-100234" });
  await expect(receipt).toHaveAttribute("href", `/app/parcels/${receipts[0].parcelId}`);
  await expect(page.getByRole("link", { name: "Back to warehouses" })).toHaveAttribute("href", "/app/warehouses");
});

test("shows a clear message for a missing warehouse and hides edit from read-only staff", async ({ page }) => {
  await page.goto("/app/warehouses/99999999-9999-4999-8999-999999999999");
  await expect(page.getByRole("alert")).toContainText("This warehouse is no longer available.");
  user = { ...admin, role: "WAREHOUSE" };
  await page.goto(`/app/warehouses/${hub.id}`);
  await expect(page.getByRole("heading", { level: 2, name: "Main Hub" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
});

test("archives after confirmation, then restores from the archived tab", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Archive Main Hub" }).click();
  await page.getByRole("button", { name: "Keep warehouse" }).click();
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Archive Main Hub" }).click();
  await page.getByRole("button", { name: "Confirm archive" }).click();
  await expect(page.getByRole("heading", { name: "No warehouses yet." })).toBeVisible();

  await page.getByRole("link", { name: "Archived" }).click();
  await expect(page).toHaveURL(/status=archived/);
  const archived = card(page, "Main Hub");
  await expect(archived).toContainText("Archived");
  await expect(archived.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore Main Hub" }).click();
  await expect(page.getByRole("heading", { name: "No archived warehouses." })).toBeVisible();
  expect(writes.map(({ method, body }) => [method, body])).toEqual([
    ["PUT", { archived: true }],
    ["PUT", { archived: false }],
  ]);
});

test("denies non company-admin users without loading warehouses", async ({ page }) => {
  user = { ...admin, role: "MERCHANT" };
  await page.goto("/app/warehouses");
  await expect(
    page.getByRole("heading", { name: "You don't have access to this page" }),
  ).toBeVisible();
});

test("fits a small screen without page-wide horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  store = [{ ...hub, name: "A very long warehouse name ".repeat(4).trim() }];
  await page.goto("/app/warehouses");
  await expect(page.getByRole("list", { name: "Warehouses" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

 test("UX-01 list search retains focus and updates without navigation", async ({ page }) => {
 const headquartersRead = page.waitForResponse(response => {
   const request = response.request();
   return request.headers()["next-action"] !== undefined && request.postData()?.includes('"kind":"headquarters"') === true;
 });
 await page.goto("/app/warehouses");
 // This mount-time header action can start after networkidle while waiting on
 // the session lock. Observe its response before measuring typing requests.
 await headquartersRead;
 await typeWithoutNavigation(page, page.getByRole("searchbox", { name: "Search warehouses", exact: true }));
});
