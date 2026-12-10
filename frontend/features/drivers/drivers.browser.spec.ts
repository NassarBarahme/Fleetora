import { typeWithoutNavigation } from "@/tests/focus-retention";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import type { SessionUser } from "@/lib/auth/session.types";
import type { Driver } from "./drivers.types";
import { contrastRatio } from "@/tests/ui-assertions";
import { signOut } from "@/tests/company-shell";

const admin: SessionUser = {
  id: "directory-admin",
  name: "Directory Admin",
  email: null,
  role: "COMPANY_ADMIN",
  orgId: "company-a",
  company: { id: "company-a", name: "Directory Logistics", currency: "ILS" },
};
const driver: Driver = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Amina Driver",
  phone: "+970599000001",
  accountState: "ACTIVE",
  status: "ACTIVE",
  vehicle: null,
};
let server: Server;
let user: SessionUser;
let status: number;
let empty: boolean;
let delay: number;
let requests: URL[];
let driverName: string;
let fleet: Driver[] | null;
let duplicatePhone: boolean;
let writes: {
  method: string;
  path: string;
  context: string | string[] | undefined;
  body: Record<string, unknown>;
}[];

// Mirrors the backend: account state for every role, live status for Company Admin only (OD-44/OD-38).
function shaped(item: Driver, role: string) {
  const { status, ...rest } = item;
  return { ...rest, accountState: status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE", ...(role === "COMPANY_ADMIN" ? { status } : {}) };
}
test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/auth/session") {
      response.end(JSON.stringify({ success: true, data: user }));
      return;
    }
    if (request.url === "/auth/logout") {
      response.end(
        JSON.stringify({ success: true, data: { message: "Logged out" } }),
      );
      return;
    }
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    if (url.pathname.startsWith("/drivers") && request.method !== "GET") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      writes.push({
        method: request.method ?? "",
        path: url.pathname,
        context: request.headers["x-fleetora-company-context"],
        body,
      });
      fleet ??= [];
      const id = url.pathname.split("/")[2];
      let record: Driver | undefined;
      if (request.method === "POST" && url.pathname === "/drivers") {
        record = {
          id: "66666666-6666-4666-8666-666666666666",
          name: String(body.name),
          phone: String(body.phone),
          accountState: "ACTIVE",
          status: "OFFLINE",
          vehicle: null,
        };
        fleet.push(record);
      } else {
        const index = fleet.findIndex((item) => item.id === id);
        if (index >= 0 && request.method === "PATCH")
          fleet[index] = {
            ...fleet[index],
            name: String(body.name),
            phone: String(body.phone),
          };
        if (index >= 0 && request.method === "PUT")
          fleet[index] = {
            ...fleet[index],
            status: body.suspended ? "SUSPENDED" : "OFFLINE",
          };
        record = fleet[index];
      }
      if (!record) {
        response.writeHead(404).end(JSON.stringify({ message: "missing" }));
        return;
      }
      response
        .writeHead(request.method === "POST" ? 201 : 200)
        .end(
          JSON.stringify({
            success: true,
            data: { companyId: user.orgId, driver: shaped(record, user.role) },
          }),
        );
      return;
    }
    if (!url.pathname.startsWith("/drivers") || request.method !== "GET") {
      response.writeHead(500).end();
      return;
    }
    requests.push(url);
    const requestUser = user;
    if (url.pathname === "/drivers/phone-check") {
      response.end(JSON.stringify({ success: true, data: { companyId: requestUser.orgId, duplicate: duplicatePhone } }));
      return;
    }
    const listed = (item: Driver) => ({
      ...shaped(item, requestUser.role),
      appActivated: item.status !== "SUSPENDED" && item.vehicle !== null,
      workload: { assigned: item.status === "ACTIVE" ? 2 : 0, outForDelivery: item.status === "ACTIVE" ? 1 : 0 },
      // The real backend sends presence to Company Admin only (OD-44).
      ...(requestUser.role === "COMPANY_ADMIN" ? { presence: ({ ACTIVE: "ONLINE", ON_BREAK: "ON_BREAK", OFFLINE: "OFFLINE", SUSPENDED: null } as const)[item.status ?? "SUSPENDED"] } : {}),
    });
    const inGroup = (item: ReturnType<typeof listed>, group: string | null) =>
      !group || (group === "ACTIVE" && item.accountState !== "SUSPENDED") || (group === "SUSPENDED" && item.accountState === "SUSPENDED") ||
      (group === "NO_VEHICLE" && item.vehicle === null) || (group === "APP_NOT_ACTIVATED" && !item.appActivated);
    const all = () => (empty ? [] : (fleet ?? [{ ...driver, name: driverName }])).map(listed)
      .filter((item) => { const search = url.searchParams.get("search"); return !search || search !== "missing" && `${item.name} ${item.phone}`.toLowerCase().includes(search.toLowerCase()); });
    if (url.pathname === "/drivers/counts") {
      if (status !== 200) { response.writeHead(status).end(JSON.stringify({ message: "private upstream detail" })); return; }
      const items = all();
      const counts = Object.fromEntries(["ACTIVE", "SUSPENDED", "NO_VEHICLE", "APP_NOT_ACTIVATED"].map((group) => [group, items.filter((item) => inGroup(item, group)).length]));
      response.end(JSON.stringify({ success: true, data: { companyId: requestUser.orgId, total: items.length, counts } }));
      return;
    }
    const record = fleet?.find((item) => url.pathname.endsWith(item.id)) ?? {
      ...driver,
      name: driverName,
    };
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (status !== 200) {
      response
        .writeHead(status)
        .end(JSON.stringify({ message: "private upstream detail" }));
      return;
    }
    if (url.pathname.endsWith('/access')) {
      response.end(JSON.stringify({ success: true, data: { companyId: requestUser.orgId, workerId: url.pathname.split('/')[2], phone: record.phone, linked: false, accessActive: false, offboarded: false, pendingInvitation: null } }));
      return;
    }
    const page = Number(url.searchParams.get("page") ?? 1);
    const items = all().filter((item) => inGroup(item, url.searchParams.get("group")));
    const data =
      url.pathname === "/drivers"
        ? {
            companyId: requestUser.orgId,
            items: fleet || !items.length ? items : items.map((item) => ({ ...item, name: page > 1 ? "Second Page Driver" : item.name })),
            page,
            pageSize: 20,
            hasNext: page === 1 && !fleet && items.length > 0 && !url.searchParams.get("search") && !url.searchParams.get("group"),
          }
        : { companyId: requestUser.orgId, driver: shaped(record, requestUser.role) };
    response.end(JSON.stringify({ success: true, data }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(3101, "127.0.0.1", resolve);
  });
});
test.beforeEach(async ({ context }) => {
  user = admin;
  status = 200;
  empty = false;
  delay = 0;
  requests = [];
  driverName = driver.name;
  duplicatePhone = false;
  fleet = null;
  writes = [];
  await context.addCookies([
    {
      name: "fleetora_access",
      value: "fixture-driver-access",
      url: "http://localhost:3100",
      httpOnly: true,
    },
    {
      name: "fleetora_refresh",
      value: "fixture-driver-refresh",
      url: "http://localhost:3100",
      httpOnly: true,
    },
  ]);
});
test.afterAll(async () => {
  if (server?.listening)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
});

async function directory(page: Page) {
  await page.goto("/app/drivers");
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { name: "Drivers", exact: true }),
  ).toBeVisible();
}

test("shows driver rows and Company Admin navigation", async ({ page }) => {
  await page.goto("/app");
  await Promise.all([
    page.waitForURL(/\/app\/drivers$/),
    page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Drivers", exact: true })
      .click(),
  ]);
  await expect(page).toHaveURL(/\/app\/drivers$/);
  await expect(
    page.getByRole("main").getByText("Amina Driver", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Drivers", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  expect(requests.every((url) => !url.searchParams.has("companyId"))).toBe(
    true,
  );
  await expect(
    page.getByRole("button", { name: "Add driver", exact: true }),
  ).toBeVisible();
});
for (const locale of ["en", "ar"] as const) test(`warns about shared phones during add and edit in ${locale} without blocking Worker saves`, async ({ page, context }) => {
  await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  const c = (en: string, ar: string) => locale === "en" ? en : ar;
  const warning = c("Another driver in this company uses this phone. Check the number before saving.", "يستخدم سائق آخر في هذه الشركة هذا الرقم. تحقق منه قبل الحفظ.");
  duplicatePhone = true;
  await page.goto("/app/drivers");
  await page.getByRole("button", { name: c("Add driver", "إضافة سائق"), exact: true }).first().click();
  let editor = page.getByRole("dialog", { name: c("Add driver", "إضافة سائق"), exact: true });
  await editor.getByLabel(c("Phone number", "رقم الهاتف")).fill("0599000001");
  await expect(editor.getByText(warning, { exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: c("Add driver", "إضافة سائق"), exact: true })).toBeEnabled();
  await editor.getByRole("button", { name: c("Cancel", "إلغاء"), exact: true }).click();
  await page.getByRole("button", { name: "Amina Driver", exact: true }).click();
  await page.getByRole("button", { name: c("Edit details", "تعديل البيانات"), exact: true }).click();
  editor = page.getByRole("dialog", { name: c("Edit driver", "تعديل السائق"), exact: true });
  await editor.getByLabel(c("Phone number", "رقم الهاتف")).fill("+970599000002");
  await expect(editor.getByText(warning, { exact: true })).toBeVisible();
  const check = requests.filter(url => url.pathname === "/drivers/phone-check").at(-1);
  expect(check?.searchParams.get("excludeId")).toBe(driver.id);
  expect(writes).toEqual([]);
});
test("places the suspension assignment notice under its action as associated helper text", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Amina Driver", exact: true }).click();
  const button = page.getByRole("button", { name: "Suspend driver", exact: true });
  await expect(button).toHaveAttribute("aria-describedby", "driver-suspension-hint");
  await expect(page.locator("#driver-suspension-hint")).toHaveText("Suspended drivers cannot receive new parcel assignments.");
  const under = await button.evaluate(el => { const hint = document.getElementById('driver-suspension-hint'); return !!hint && !!(el.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING); });
  expect(under).toBe(true);
});
test("adds, edits, suspends, and reactivates a driver record", async ({
  page,
}) => {
  fleet = [];
  empty = false;
  await directory(page);
  await expect(page.getByText("No drivers yet.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add driver" }).first().click();
  const editor = page.getByRole("dialog", { name: "Add driver" });
  await expect(editor.getByLabel("Full name")).toBeFocused();
  await editor.getByLabel("Full name").fill("Lina Haddad");
  await editor.getByLabel("Phone number").fill("call me");
  await editor.getByRole("button", { name: "Add driver" }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "Check the driver name and phone number",
  );
  expect(writes).toEqual([]);
  await editor.getByLabel("Phone number").fill(" +970 59 111 2222 ");
  await editor.getByRole("button", { name: "Add driver" }).click();
  const details = page.getByRole("dialog", { name: "Driver details" });
  await expect(details.getByText("Lina Haddad", { exact: true })).toBeVisible();
  await expect(details.getByText("Offline", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Drivers", exact: true }).getByText("Lina Haddad", { exact: true }),
  ).toBeVisible();

  await details.getByRole("button", { name: "Edit details" }).click();
  const edit = page.getByRole("dialog", { name: "Edit driver" });
  await expect(edit.getByLabel("Full name")).toHaveValue("Lina Haddad");
  await edit.getByLabel("Full name").fill("Lina H. Haddad");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(
    details.getByText("Lina H. Haddad", { exact: true }),
  ).toBeVisible();

  await details.getByRole("button", { name: "Suspend driver" }).click();
  await expect(
    details.getByText(/Suspend Lina H\. Haddad\?/),
  ).toBeVisible();
  await details.getByRole("button", { name: "Keep active" }).click();
  expect(writes.filter((write) => write.method === "PUT")).toEqual([]);
  await details.getByRole("button", { name: "Suspend driver" }).click();
  await expect(details.getByRole("button", { name: "Confirm suspension" })).toBeDisabled();
  await details.getByLabel("Suspension reason").fill('Documented operational review');
  await details.getByRole("button", { name: "Confirm suspension" }).click();
  await expect(details.getByText("Suspended", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Reactivate driver" }).click();
  await expect(details.getByText("Offline", { exact: true })).toBeVisible();

  expect(writes).toEqual([
    {
      method: "POST",
      path: "/drivers",
      context: "company-a",
      body: { name: "Lina Haddad", phone: "+970 59 111 2222" },
    },
    {
      method: "PATCH",
      path: "/drivers/66666666-6666-4666-8666-666666666666",
      context: "company-a",
      body: { name: "Lina H. Haddad", phone: "+970 59 111 2222" },
    },
    {
      method: "PUT",
      path: "/drivers/66666666-6666-4666-8666-666666666666/suspension",
      context: "company-a",
      body: { suspended: true, reason: 'Documented operational review' },
    },
    {
      method: "PUT",
      path: "/drivers/66666666-6666-4666-8666-666666666666/suspension",
      context: "company-a",
      body: { suspended: false },
    },
  ]);
});
test("UX-01/UI-00 searches as you type without a Search button or URL change, pages in place, and opens details", async ({
  page,
}) => {
  await directory(page);
  await expect(page.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("main").getByText("Second Page Driver", { exact: true }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/app\/drivers$/);
  expect(requests.some((url) => url.pathname === "/drivers" && url.searchParams.get("page") === "2")).toBe(true);
  await page.getByRole("searchbox", { name: "Search drivers" }).fill("Amina");
  await expect.poll(() => requests.some((url) => url.pathname === "/drivers" && url.searchParams.get("search") === "Amina" && url.searchParams.get("page") === "1")).toBe(true);
  await expect.poll(() => requests.some((url) => url.pathname === "/drivers/counts" && url.searchParams.get("search") === "Amina")).toBe(true);
  await expect(page).toHaveURL(/\/app\/drivers$/);
  const view = page.getByRole("button", { name: "Amina Driver", exact: true });
  await view.first().click();
  const dialog = page.getByRole("dialog", { name: "Driver details" });
  await expect(dialog.getByText("+970599000001", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close details" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(view.first()).toBeFocused();
  await page.getByRole("searchbox", { name: "Search drivers" }).fill("missing");
  await expect(page.getByText("No drivers match your search.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search drivers" })).toHaveValue("");
  await expect(page.getByRole("main").getByText("Amina Driver", { exact: true }).first()).toBeVisible();
});
test("shows loading, empty, and safe retry states", async ({ page }) => {
  delay = 700;
  empty = true;
  await directory(page);
  await expect(
    page.getByRole("status").filter({ hasText: "Loading drivers" }),
  ).toBeVisible();
  await expect(
    page.getByText("No drivers yet.", { exact: true }),
  ).toBeVisible();
  status = 503;
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "couldn’t load drivers",
  );
  await expect(page.locator("body")).not.toContainText(
    "private upstream detail",
  );
  status = 200;
  empty = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByRole("main").getByText("Amina Driver", { exact: true }).first(),
  ).toBeVisible();
});
for (const role of ["PLATFORM_ADMIN", "MERCHANT", "ACCOUNTANT"] as const) {
  test(`denies ${role} directory entry and hides operational navigation`, async ({
    page,
  }) => {
    user = {
      ...admin,
      role,
      ...(role === "PLATFORM_ADMIN" ? { orgId: null, company: null } : {}),
    };
    await page.goto("/app/drivers");
    // OD-15: platform staff have no company workspace and land in the platform console.
    if (role === "PLATFORM_ADMIN")
      await expect(page).toHaveURL(/\/platform$/, { timeout: 15_000 });
    else
      await expect(
        page.getByRole("heading", {
          name: "You don't have access to this page",
        }),
      ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Drivers", exact: true }),
    ).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });
}
test("redirects missing credentials and removes stale tenant data after identity change", async ({
  page,
  context,
}) => {
  await context.clearCookies();
  await page.goto("/app/drivers");
  await expect(page).toHaveURL("/login?next=%2Fapp%2Fdrivers");
  await context.addCookies([
    {
      name: "fleetora_access",
      value: "fixture-driver-access",
      url: "http://localhost:3100",
      httpOnly: true,
    },
  ]);
  await directory(page);
  await expect(
    page.getByRole("main").getByText("Amina Driver", { exact: true }).first(),
  ).toBeVisible();
  user = { ...admin, role: "PLATFORM_ADMIN", orgId: null, company: null };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/platform$/, { timeout: 15_000 });
  await expect(page.getByText("Amina Driver")).toHaveCount(0);
});
test("handles API authentication rejection without retaining driver data", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  status = 401;
  await page.goto("/app/drivers");
  await expect(page).toHaveURL("/login?reason=expired&next=%2Fapp%2Fdrivers");
  expect(
    (await context.cookies()).filter((cookie) =>
      ["fleetora_access", "fleetora_refresh"].includes(cookie.name),
    ),
  ).toHaveLength(0);
  await expect(page.getByText("Amina Driver")).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("keeps mobile layout, navigation, and details usable", async ({
  page,
}) => {
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await directory(page);
    await expect(
      page.getByRole("main").getByText("Amina Driver", { exact: true }).first(),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.screenshot({
    path: test.info().outputPath("drivers-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({
    path: test.info().outputPath("drivers-mobile.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Amina Driver", exact: true })
    .click();
  const details = page.getByRole("dialog", { name: "Driver details" });
  await expect(
    details.getByText("+970599000001", { exact: true }),
  ).toBeVisible();
  expect(
    await details.evaluate(
      (element) => element.getBoundingClientRect().width <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  const trigger = page.getByRole("button", { name: "Open navigation" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Open navigation" });
  await expect(
    dialog.getByRole("link", { name: "Drivers", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole("link", { name: "Account & security" }).click();
  await expect(
    page.getByRole("heading", { name: "Your account" }),
  ).toBeVisible();
});

test("discards a delayed old-company read after the same admin changes company", async ({
  page,
}) => {
  delay = 800;
  await directory(page);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  user = {
    ...admin,
    orgId: "company-b",
    company: { id: "company-b", name: "Company B", currency: "ILS" },
  };
  driverName = "Company B Driver";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("main").getByText("Company B Driver", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Amina Driver", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Workspace sidebar" }).getByTitle("Company B", { exact: true })).toBeVisible();
});

test("clears driver details on cross-tab invalidation and logout", async ({
  page,
  context,
}) => {
  await directory(page);
  await page.getByRole("button", { name: "Amina Driver" }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Driver details" })
      .getByText("+970599000001"),
  ).toBeVisible();
  user = {
    ...admin,
    id: "another-admin",
    orgId: "company-b",
    company: { id: "company-b", name: "Company B", currency: "ILS" },
  };
  driverName = "New Session Driver";
  await page.evaluate(() => {
    const channel = new BroadcastChannel("fleetora-session");
    channel.postMessage("session-invalidated");
    channel.close();
  });
  await expect(
    page.getByText("New Session Driver", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Driver details" }),
  ).toHaveCount(0);
  await expect(page.getByText("Amina Driver", { exact: true })).toHaveCount(0);
  await signOut(page);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("New Session Driver")).toHaveCount(0);
  expect(
    (await context.cookies()).filter((cookie) =>
      ["fleetora_access", "fleetora_refresh"].includes(cookie.name),
    ),
  ).toHaveLength(0);
});

test("keeps long driver names within the mobile viewport", async ({ page }) => {
  driverName = "A".repeat(180);
  await page.setViewportSize({ width: 320, height: 812 });
  await directory(page);
  await expect(
    page.getByRole("main").getByText(driverName, { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: driverName, exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByText(driverName, { exact: true }),
  ).toBeVisible();
});

for (const code of [404, 503, 403]) {
  test(`handles detail rejection ${code} safely`, async ({ page }) => {
    await directory(page);
    await expect(
      page.getByRole("main").getByText("Amina Driver", { exact: true }),
    ).toBeVisible();
    status = code;
    await page
      .getByRole("button", { name: "Amina Driver", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Driver details" });
    if (code === 403)
      await expect(
        dialog.getByRole("heading", {
          name: "You don't have access to this page",
        }),
      ).toBeVisible();
    else await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog).not.toContainText("private upstream detail");
    await expect(
      dialog.getByText("+970599000001", { exact: true }),
    ).toHaveCount(0);
    if (code === 503) {
      status = 200;
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(
        dialog.getByText("+970599000001", { exact: true }),
      ).toBeVisible();
    }
  });
}

test("ignores an unknown tab and seeds only a single deep-linked search", async ({ page }) => {
  await page.goto("/app/drivers?group=ONLINE&search=a&search=b");
  await expect(page.getByRole("main").getByText("Amina Driver", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("searchbox", { name: "Search drivers" })).toHaveValue("");
  expect(requests.every((url) => !url.searchParams.has("group") && !url.searchParams.has("search"))).toBe(true);
  await page.goto("/app/drivers?search=Amina");
  await expect(page.getByRole("searchbox", { name: "Search drivers" })).toHaveValue("Amina");
  await expect.poll(() => requests.some((url) => url.searchParams.get("search") === "Amina")).toBe(true);
});

test("provides labeled keyboard controls and readable text contrast", async ({
  page,
}) => {
  await directory(page);
  const main = page.getByRole("main");
  await expect(main.getByText("Amina Driver", { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search drivers" });
  await search.focus();
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Amina Driver" })).toBeFocused();
  for (const target of [
    main.getByText("059 900 0001", { exact: true }),
    main.getByText("Online", { exact: true }),
    main.getByRole("button", { name: /^Active/ }),
  ]) {
    expect(await contrastRatio(target)).toBeGreaterThanOrEqual(4.5);
  }
  await page.getByRole("button", { name: "Amina Driver" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Driver details" });
  await expect(
    dialog.getByRole("button", { name: "Close details" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  // Native dialogs can send Tab to browser chrome when they have one control.
  // The page behind the modal must remain inaccessible, and reverse Tab returns.
  await expect(search).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Close details" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Amina Driver" }),
  ).toBeFocused();
});

test("renders the real assigned vehicle summary, every status, and unassigned cards in a responsive grid", async ({
  page,
}) => {
  fleet = [
    {
      ...driver,
      name: "Amina Driver",
      status: "ACTIVE",
      vehicle: {
        id: "99999999-9999-4999-8999-999999999999",
        type: "VAN",
        plateNumber: "DEMO-101",
      },
    },
    {
      ...driver,
      id: "44444444-4444-4444-8444-444444444444",
      name: "Omar Rider",
      status: "ON_BREAK",
      vehicle: {
        id: "88888888-8888-4888-8888-888888888888",
        type: "MOTORCYCLE",
        plateNumber: "",
      },
    },
    {
      ...driver,
      id: "55555555-5555-4555-8555-555555555555",
      name: "Lina Driver",
      status: "SUSPENDED",
      vehicle: null,
    },
    {
      ...driver,
      id: "66666666-6666-4666-8666-666666666666",
      name: "Zaid Driver",
      status: "OFFLINE",
      vehicle: {
        id: "77777777-7777-4777-8777-777777777777",
        type: "TRUCK",
        plateNumber: "DEMO-TRUCK",
      },
    },
  ];
  await directory(page);
  const cards = page.getByRole("list", { name: "Drivers", exact: true });
  await expect(cards.getByRole("article")).toHaveCount(4);
  for (const text of [
    "Online",
    "On break",
    "Suspended",
    "Offline",
    "DEMO-101",
    "No vehicle assigned",
    "Not provided",
  ])
    await expect(cards.getByText(text, { exact: true }).first()).toBeVisible();
  await expect(
    cards.getByRole("img", { name: "Vehicle type icon: Motorcycle" }),
  ).toBeVisible();
  await expect(cards.getByRole("img", { name: /logo$/ })).toHaveCount(0);
  await expect(cards.getByText("Brand not recorded")).toHaveCount(3);
  for (const [width, columns] of [
    [375, 1],
    [900, 2],
    [1440, 3],
  ]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect
      .poll(() =>
        cards.evaluate(
          (element) =>
            getComputedStyle(element).gridTemplateColumns.split(" ").length,
        ),
      )
      .toBe(columns);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.screenshot({
    path: test.info().outputPath("driver-cards-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.screenshot({
    path: test.info().outputPath("driver-cards-mobile.png"),
    fullPage: true,
  });
  await cards
    .getByRole("button", { name: "Amina Driver", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Driver details" });
  await expect(dialog.getByText("DEMO-101", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Assigned vehicle" }),
  ).toBeVisible();
  await expect(dialog.getByText("Brand not recorded")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Change vehicle", exact: true }),
  ).toBeVisible();
});

 test("UX-01 list search retains focus and updates without navigation", async ({ page }) => {
 await page.goto("/app/drivers");
 await typeWithoutNavigation(page, page.getByRole("searchbox", { name: "Search drivers", exact: true }));
});

const team = (): Driver[] => [
  { ...driver, name: "Amina Driver", status: "ACTIVE", vehicle: { id: "99999999-9999-4999-8999-999999999999", type: "VAN", plateNumber: "DEMO-101" } },
  { ...driver, id: "44444444-4444-4444-8444-444444444444", name: "Omar Rider", phone: "+14155550100", status: "OFFLINE", vehicle: null },
  { ...driver, id: "55555555-5555-4555-8555-555555555555", name: "Lina Driver", status: "SUSPENDED", vehicle: null },
];

for (const locale of ["en", "ar"] as const)
  test(`OD-44 account-state tabs show counts equal to the list, sync to the URL and Back, in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    const c = (en: string, ar: string) => (locale === "en" ? en : ar);
    fleet = team();
    await page.goto("/app/drivers");
    const tabs = page.getByRole("navigation", { name: c("Driver account state", "حالة حساب السائق") });
    const cards = page.getByRole("list", { name: c("Drivers", "السائقون"), exact: true }).getByRole("article");
    await expect(cards).toHaveCount(3);
    const expected: [string, string, number][] = [
      ["All", "الكل", 3], ["Active", "نشط", 2], ["Suspended", "موقوف", 1], ["No vehicle", "بدون مركبة", 2], ["App not activated", "التطبيق غير مفعّل", 2],
    ];
    for (const [en, ar, count] of expected) {
      const tab = tabs.getByRole("button", { name: `${c(en, ar)} ${count}`, exact: true });
      await expect(tab).toBeVisible();
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await expect(cards).toHaveCount(count);
    }
    await expect(page).toHaveURL(/\?group=APP_NOT_ACTIVATED$/);
    expect(requests.filter((url) => url.pathname === "/drivers").at(-1)?.searchParams.get("group")).toBe("APP_NOT_ACTIVATED");
    await page.goBack();
    await expect(page).toHaveURL(/\?group=NO_VEHICLE$/);
    await expect(tabs.getByRole("button", { name: new RegExp(`^${c("No vehicle", "بدون مركبة")}`) })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(cards).toHaveCount(2);
  });

test("OD-44/OD-40/OD-46 Company Admin cards show initials, national phone, vehicle, workload and the live badge, without cash", async ({ page }) => {
  fleet = team();
  await directory(page);
  const list = page.getByRole("list", { name: "Drivers", exact: true });
  const amina = list.getByRole("article", { name: "Amina Driver" });
  await expect(amina.getByText("AD", { exact: true })).toBeVisible();
  await expect(amina.getByText("059 900 0001", { exact: true })).toHaveAttribute("dir", "ltr");
  await expect(amina.getByText("DEMO-101", { exact: true })).toBeVisible();
  const workload = amina.getByRole("definition");
  await expect(workload).toHaveText(["2", "1"]);
  await expect(amina.getByText("Online", { exact: true })).toBeVisible();
  const omar = list.getByRole("article", { name: "Omar Rider" });
  await expect(omar.getByText("+14155550100", { exact: true })).toBeVisible();
  await expect(omar.getByText("Offline", { exact: true })).toBeVisible();
  await expect(omar.getByText("App not activated", { exact: true })).toBeVisible();
  const lina = list.getByRole("article", { name: "Lina Driver" });
  await expect(lina.getByText("Suspended", { exact: true })).toBeVisible();
  await expect(lina.getByText(/Online|Offline|On break/)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(/cash|COD|₪/i);
});

test("OD-44/OD-38 Operations sees the same list without any live Online/Offline badge", async ({ page }) => {
  user = { ...admin, role: "OPERATIONS" };
  fleet = team();
  await directory(page);
  const list = page.getByRole("list", { name: "Drivers", exact: true });
  await expect(list.getByRole("article")).toHaveCount(3);
  await expect(list.getByText(/^(Online|Offline|On break)$/)).toHaveCount(0);
  await expect(list.getByText("Suspended", { exact: true })).toBeVisible();
  await expect(list.getByRole("article", { name: "Amina Driver" }).getByRole("definition")).toHaveText(["2", "1"]);
});

test("UI-00 the whole card opens the driver by pointer and the name by keyboard", async ({ page }) => {
  fleet = team();
  await directory(page);
  const amina = page.getByRole("article", { name: "Amina Driver" });
  await amina.getByText("DEMO-101", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Driver details" });
  await expect(dialog.getByText("+970599000001", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Omar Rider", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
});

test("UI-00 Add driver dialog has a single close control and keeps phone validation", async ({ page }) => {
  await directory(page);
  await page.getByRole("button", { name: "Add driver" }).first().click();
  const editor = page.getByRole("dialog", { name: "Add driver" });
  await expect(editor.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(1);
  await editor.getByLabel("Full name").fill("Lina Haddad");
  await editor.getByLabel("Phone number").fill("+000");
  await editor.getByRole("button", { name: "Add driver" }).click();
  await expect(editor.getByRole("alert")).toContainText("Check the driver name and phone number");
  expect(writes).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
});

for (const locale of ["en", "ar"] as const)
  test(`UI-00 at 390px the tabs wrap into a grid and nothing scrolls sideways in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    fleet = team();
    await page.goto("/app/drivers");
    const list = page.getByRole("list", { name: locale === "en" ? "Drivers" : "السائقون", exact: true });
    await expect(list.getByRole("article")).toHaveCount(3);
    const grid = page.getByRole("navigation", { name: locale === "en" ? "Driver account state" : "حالة حساب السائق" }).getByRole("list");
    expect(await grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(3);
    expect(await grid.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (locale === "ar") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.screenshot({ path: test.info().outputPath(`drivers-390-${locale}.png`), fullPage: true });
  });

for (const locale of ["en", "ar"] as const)
  test(`labels the workload as parcels with the driver now, not today, in ${locale}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    fleet = team();
    await page.goto("/app/drivers");
    const card = page.getByRole("article", { name: "Amina Driver" });
    await expect(card.getByText(locale === "en" ? "With driver now" : "معه الآن", { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(locale === "en" ? /today's workload/i : "اليوم");
  });

test("OD-44/OD-38 Operations driver details show account state only, never the live status", async ({ page }) => {
  user = { ...admin, role: "OPERATIONS" };
  fleet = team();
  await directory(page);
  await page.getByRole("button", { name: "Amina Driver", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Driver details" });
  await expect(details.getByText("+970599000001", { exact: true })).toBeVisible();
  await expect(details.getByText(/^(Online|Offline|On break)$/)).toHaveCount(0);
  await expect(details.getByText("Active", { exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Suspend driver" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Lina Driver", exact: true }).click();
  await expect(details.getByText("Suspended", { exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Reactivate driver" })).toBeVisible();
});
