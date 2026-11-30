import { createServer, type Server } from "node:http";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { businessToday, shiftIsoDate } from "@/lib/date-time";

const companyId = "10000000-0000-4000-8000-000000000001";
const parcelId = "10000000-0000-4000-8000-000000000004";
let server: Server;
let role = "COMPANY_ADMIN",
  mode = "normal";
let queries: URLSearchParams[] = [];
let delay = 0;
const capabilities = [
  "view",
  "manageMerchants",
  "manageParcels",
  "manageReturns",
  "advanceReturns",
  "warehouseOperations",
  "collect",
  "remit",
  "viewFinance",
  "createSettlements",
  "approveSettlements",
  "paySettlements",
];
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    const send = (data: Record<string, unknown>) =>
      res.end(JSON.stringify({ success: true, data: { companyId, ...data } }));
    if (url.pathname === "/auth/session")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            id: "10000000-0000-4000-8000-000000000002",
            name: "Fixture Admin",
            email: null,
            role,
            orgId: companyId,
            company: {
              id: companyId,
              name: "Fixture Company",
              currency: "ILS",
            },
          },
        }),
      );
    if (url.pathname === "/parcels/config")
      return send({
        capabilities: Object.fromEntries(
          capabilities.map((key) => [
            key,
            key === "view" || role === "COMPANY_ADMIN",
          ]),
        ),
        transitions: {},
        currencies: ["ILS"],
      });
    if (url.pathname === "/operation-lookups")
      return send({
        items: [{ id: parcelId, label: "Fixture Merchant", detail: "" }],
        selected: null,
      });
    if (url.pathname === "/parcel-operations/dashboard") {
      queries.push(url.searchParams);
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (mode === "error")
        return res
          .writeHead(503)
          .end(JSON.stringify({ message: "private diagnostic" }));
      if (mode === "backlog") {
        // A currently failed parcel created three business days ago: the API's
        // existing createdAt date filter removes it from dated dashboard reads.
        const created = shiftIsoDate(businessToday(), -3);
        const from = url.searchParams.get("from"),
          to = url.searchParams.get("to");
        const count =
          (!from || created >= from) && (!to || created <= to) ? 1 : 0;
        return send({
          counts: { total: count },
          needsAttention: {
            failedDeliveries: count,
            unassigned: count,
            pendingPickups: count,
            pendingReturns: count,
          },
          pipeline: [{ status: "FAILED_DELIVERY", count }],
          legacyCount: 0,
          statusDistribution: [],
          recentActivity: [],
          money: [],
          attention: [],
          pendingReturns: [],
        });
      }
      const empty = mode === "empty" || mode === "pickups-only",
        clear = mode === "clear" || empty;
      const important = url.searchParams.get("importantOnly") === "true";
      const activity = Array.from(
        { length: important ? 3 : 12 },
        (_, index) => ({
          id: `10000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
          shipmentId: parcelId,
          event:
            index === 1
              ? "DRIVER_ASSIGNED"
              : index === 4
                ? "PARCEL_EDITED"
                : "STATUS_CHANGED",
          occurredAt:
            index < 4 ? "2026-11-29T22:30:00Z" : "2026-11-29T18:00:00Z",
          fromStatus: "OUT_FOR_DELIVERY",
          toStatus:
            index === 2
              ? "CANCELLED"
              : index === 3 || index === 4
                ? "DELIVERED"
                : "FAILED_DELIVERY",
          actor: { name: "Fixture Operator", role: "OPERATIONS" },
          reason: "UNREACHABLE",
          note:
            index === 6
              ? "A long delivery explanation that must remain readable in full on a narrow screen. ".repeat(
                  3,
                )
              : null,
          changes: [],
          oldWorkerName: "Old Driver",
          newWorkerName: "New Driver",
          trackingNumber: "1234567897",
          merchantName: "Fixture Merchant",
          important: true,
        }),
      );
      return send({
        counts: { total: empty ? 0 : 22 },
        needsAttention: {
          failedDeliveries: clear ? 0 : 2,
          unassigned: clear ? 0 : 3,
          pendingPickups:
            role === "ACCOUNTANT"
              ? null
              : mode === "pickups-only"
                ? 4
                : clear
                  ? 0
                  : 4,
          pendingReturns: clear ? 0 : 1,
        },
        pipeline: [
          { status: "CREATED", count: empty ? 0 : 5 },
          { status: "OUT_FOR_DELIVERY", count: empty ? 0 : 7 },
          { status: "FAILED_DELIVERY", count: empty ? 0 : 2 },
          { status: "RETURN_IN_PROGRESS", count: empty ? 0 : 1 },
        ],
        legacyCount: 0,
        statusDistribution: [],
        recentActivity: clear ? [] : activity,
        money: [],
        attention: [],
        pendingReturns: [],
      });
    }
    return send({ items: [], page: 1, pageSize: 25, hasNext: false });
  });
  await new Promise<void>((resolve) =>
    server.listen(3101, "127.0.0.1", resolve),
  );
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(async ({ context }) => {
  role = "COMPANY_ADMIN";
  mode = "normal";
  queries = [];
  delay = 0;
  await context.addCookies([
    {
      name: "fleetora_access",
      value: "isolated-today-fixture",
      url: "http://localhost:3100",
      httpOnly: true,
    },
  ]);
  await context.addCookies([
    { name: "fleetora_locale", value: "en", url: "http://localhost:3100" },
  ]);
});

test("OD-26/30/32/35 action cards and ordered pipeline link to filtered lists; one primary action", async ({
  page,
}) => {
  await page.goto("/app/operations");
  await expect(
    page.getByRole("heading", { name: "Today's work", level: 2, exact: true }),
  ).toBeVisible();
  const attention = page.getByRole("region", {
    name: "Needs your attention",
    exact: true,
  });
  await expect(attention.getByRole("link")).toHaveCount(4);
  await expect(
    attention.locator('a[href*="statuses=FAILED_DELIVERY"]'),
  ).toContainText("2");
  await expect(attention.locator('a[href*="unassigned=true"]')).toContainText(
    "3",
  );
  await expect(attention.locator('a[href="/app/pickups"]')).toContainText("4");
  await expect(attention.locator('a[href="/app/returns"]')).toContainText("1");
  const pipeline = page.getByRole("navigation", { name: "Parcel pipeline" });
  await expect(pipeline.getByRole("link")).toHaveText([
    /Intake.*5/,
    /Delivery.*9/,
    /Returns.*1/,
    /Closed.*0/,
  ]);
  await expect(pipeline.getByRole("link").nth(1)).toHaveAttribute(
    "href",
    /statuses=ASSIGNED%2COUT_FOR_DELIVERY%2CFAILED_DELIVERY/,
  );
  await expect(
    page.getByText("Status distribution", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Balances by currency", { exact: true }),
  ).toHaveCount(0);
  const create = page.getByRole("button", {
    name: "+ New parcel",
    exact: true,
  });
  await expect(create).toHaveCSS("background-color", "rgb(245, 165, 36)");
  await create.click();
  // OD-36: parcel creation is a full page, not a dialog.
  await expect(page).toHaveURL(/\/app\/parcels\/new$/, { timeout: 30_000 });
});
test("OD-21/27/29/31 activity has day groups, identity, actor, failure reason, relative time and important server filter", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-30T08:00:00Z"));
  await page.goto("/app/operations");
  const feed = page.getByRole("region", {
    name: "Recent activity",
    exact: true,
  });
  await expect(feed.getByRole("link")).toHaveCount(8);
  await expect(
    feed.getByRole("heading", { name: "Today · 30/11" }),
  ).toBeVisible();
  await expect(
    feed.getByRole("heading", { name: "Yesterday · 29/11" }),
  ).toBeVisible();
  const first = feed.getByRole("link").first();
  await expect(first).toContainText("123 456 7897");
  await expect(first).toContainText("Fixture Merchant");
  await expect(first).toContainText("Fixture Operator");
  await expect(first).toContainText("Operations staff");
  await expect(first).toContainText("Customer unreachable");
  await expect(first.locator("time")).toHaveAttribute("title", /30\/11\/2026/);
  await expect(first).toHaveAttribute("href", `/app/parcels/${parcelId}`);
  await page.getByRole("button", { name: "View all", exact: true }).click();
  await expect(feed.getByRole("link")).toHaveCount(12);
  await page.getByRole("button", { name: "Important", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.get("importantOnly")).toBe("true");
  await expect(feed.getByRole("link")).toHaveCount(3);
  await expect(
    feed.getByRole("button", { name: "Important", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await feed.getByRole("button", { name: "All", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.has("importantOnly")).toBe(false);
  await expect(
    feed.getByRole("button", { name: "All", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
test("UX-01/OD-29 quick dates and collapsed record filters update in place without search focus loss", async ({
  page,
}) => {
  await page.goto("/app/operations");
  const search = page.getByLabel("Search parcels", { exact: true });
  await search.fill("تجربة");
  await expect.poll(() => queries.at(-1)?.get("search")).toBe("تجربة");
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\/app\/operations$/);
  await expect(
    page.getByRole("combobox", { name: "Merchants", exact: true }),
  ).toBeHidden();
  await page.getByText("Filters (0)", { exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Merchants", exact: true });
  await picker.fill("Fixture");
  await page
    .getByRole("option", { name: "Fixture Merchant", exact: true })
    .click();
  await expect.poll(() => queries.at(-1)?.get("merchantId")).toBe(parcelId);
  await expect(page.getByText("Filters (1)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Yesterday", exact: true }).click();
  await expect.poll(() => queries.at(-1)?.get("from")).not.toBeNull();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Date range", exact: true }),
  ).toBeVisible();
});
test("OD-26 zero, all clear, loading, error and role-dependent states", async ({
  page,
}) => {
  mode = "empty";
  await page.goto("/app/operations");
  await expect(
    page.getByRole("heading", {
      name: "Create your first parcel",
      exact: true,
    }),
  ).toBeVisible();
  mode = "clear";
  await page.reload();
  await expect(page.getByText("All clear", { exact: true })).toBeVisible();
  mode = "error";
  delay = 800;
  await page.reload();
  await expect(
    page.getByText("Loading operations...", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Operations are temporarily unavailable. Try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("private diagnostic")).toHaveCount(0);
  mode = "normal";
  delay = 0;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByText("Needs your attention", { exact: true }),
  ).toBeVisible();
  role = "ACCOUNTANT";
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Needs your attention", exact: true })
      .getByRole("link"),
  ).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "+ New parcel", exact: true }),
  ).toHaveCount(0);
});
test("OD-30 pending pickups remain actionable when no parcels match", async ({
  page,
}) => {
  mode = "pickups-only";
  await page.goto("/app/operations");
  await expect(
    page.getByRole("heading", {
      name: "Create your first parcel",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Needs your attention", exact: true })
      .locator('a[href="/app/pickups"]'),
  ).toContainText("4");
});
test("OD-26 open backlog includes a failed delivery from three days ago with Today selected", async ({
  page,
}) => {
  mode = "backlog";
  await page.goto("/app/operations");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  const attention = page.getByRole("region", {
    name: "Needs your attention",
    exact: true,
  });
  await expect(
    attention.locator('a[href*="statuses=FAILED_DELIVERY"]'),
  ).toContainText("1");
  await expect(attention.getByRole("link")).toHaveCount(4);
  for (const link of await attention.getByRole("link").all()) {
    await expect(link).toContainText("1");
    const href = await link.getAttribute("href");
    expect(href).not.toMatch(/[?&](from|to)=/);
  }
  const pipeline = page.getByRole("navigation", { name: "Parcel pipeline" });
  await expect(pipeline.getByRole("link").nth(1)).toHaveText(/Delivery.*0/);
  await expect
    .poll(() =>
      queries.some(
        (query) =>
          query.get("from") === businessToday() &&
          query.get("to") === businessToday(),
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "Yesterday", exact: true }).click();
  await expect(pipeline.getByRole("link").nth(1)).toHaveText(/Delivery.*0/);
  await expect(
    attention.locator('a[href*="statuses=FAILED_DELIVERY"]'),
  ).toContainText("1");
  expect(
    queries.filter((query) => !query.has("from") && !query.has("to")),
  ).toHaveLength(1);
});
for (const locale of ["en", "ar"])
  for (const width of [1280, 390]) {
    test(`UI-00/OD-26 ${locale} ${width}px keyboard, overflow and screenshot`, async ({
      page,
      context,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.clock.setFixedTime(new Date("2026-11-30T08:00:00Z"));
      const runtimeErrors: string[] = [];
      page.on("pageerror", (error) => runtimeErrors.push(error.message));
      await context.addCookies([
        {
          name: "fleetora_locale",
          value: locale,
          url: "http://localhost:3100",
        },
      ]);
      await page.goto("/app/operations");
      await expect(
        page.getByRole("heading", {
          name: locale === "ar" ? "شغل اليوم" : "Today's work",
          level: 2,
          exact: true,
        }),
      ).toBeVisible();
      const today = page.getByRole("button", {
        name: locale === "ar" ? "اليوم" : "Today",
        exact: true,
      });
      await expect(today).toHaveAttribute("aria-pressed", "true");
      await expect(today).toHaveCSS("background-color", "rgb(11, 31, 51)");
      await expect(today).toHaveCSS("color", "rgb(255, 255, 255)");
      const search = page.getByLabel(
        locale === "ar" ? "البحث عن طرد" : "Search parcels",
        { exact: true },
      );
      const dateBox = await today.boundingBox(),
        searchBox = await search.boundingBox();
      expect(dateBox && searchBox).toBeTruthy();
      if (!dateBox || !searchBox) throw new Error("Missing toolbar controls");
      if (width === 390)
        expect(searchBox.y).toBeGreaterThanOrEqual(dateBox.y + dateBox.height);
      else
        expect(
          Math.abs(dateBox.y + dateBox.height - searchBox.y - searchBox.height),
        ).toBeLessThanOrEqual(2);
      await expect(page.locator("main details")).not.toHaveAttribute("open");
      const pipeline = page.getByRole("navigation", {
        name: locale === "ar" ? "مراحل الطرود" : "Parcel pipeline",
      });
      const stage = pipeline.getByRole("link").first();
      await expect(stage).toHaveCSS("cursor", "pointer");
      await expect(stage.locator("svg")).toHaveCount(1);
      const beforeHover = await stage.evaluate(
        (node) => getComputedStyle(node).backgroundColor,
      );
      await stage.hover();
      await expect(stage).not.toHaveCSS("background-color", beforeHover);
      await stage.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(stage).toBeFocused();
      await expect(stage).toHaveCSS("outline-style", "solid");
      const feed = page.getByRole("region", {
        name: locale === "ar" ? "الأحداث الأخيرة" : "Recent activity",
        exact: true,
      });
      await expect(
        feed.getByRole("heading", {
          name: locale === "ar" ? "اليوم · 30/11" : "Today · 30/11",
        }),
      ).toBeVisible();
      await expect(feed.getByRole("checkbox")).toHaveCount(0);
      const allActivity = feed.getByRole("button", {
        name: locale === "ar" ? "الكل" : "All",
        exact: true,
      });
      await expect(allActivity).toHaveAttribute("aria-pressed", "true");
      await expect(allActivity).toHaveCSS(
        "background-color",
        "rgb(11, 31, 51)",
      );
      const rows = feed.getByRole("link");
      const colors = [
        "rgb(180, 35, 50)",
        "rgb(30, 64, 175)",
        "rgb(180, 35, 50)",
        "rgb(22, 101, 52)",
        "rgb(82, 101, 121)",
      ];
      for (let index = 0; index < colors.length; index++) {
        const icon = rows.nth(index).locator("svg").first();
        await expect(icon).toHaveAttribute("aria-hidden", "true");
        await expect(icon).toHaveCSS("color", colors[index]);
      }
      const firstRow = rows.first();
      const tracking = await firstRow.locator("bdi").first().boundingBox();
      const badge = await firstRow.locator("[data-status]").boundingBox();
      const sentence = firstRow.locator("p").first();
      const sentenceBox = await sentence.boundingBox();
      const timeBox = await firstRow.locator("time").boundingBox();
      if (!tracking || !badge || !sentenceBox || !timeBox)
        throw new Error("Missing compact activity content");
      expect(
        Math.abs(tracking.y + tracking.height / 2 - badge.y - badge.height / 2),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(
          sentenceBox.y +
            sentenceBox.height / 2 -
            timeBox.y -
            timeBox.height / 2,
        ),
      ).toBeLessThanOrEqual(4);
      expect(sentenceBox.height).toBeLessThanOrEqual(24);
      expect((await firstRow.boundingBox())?.height).toBeLessThanOrEqual(88);
      await expect(sentence).toContainText(
        locale === "ar" ? "السبب:" : "Reason:",
      );
      await expect(rows.nth(6)).toContainText(
        "A long delivery explanation that must remain readable in full on a narrow screen.",
      );
      await expect(
        page.getByText(
          locale === "ar" ? "تحتاج انتباهك" : "Needs your attention",
          { exact: true },
        ),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: path.join(
          process.env.INIT_CWD ?? testInfo.config.rootDir,
          "../.task-work/today-work",
          `${locale}-${width}.png`,
        ),
        fullPage: true,
      });
      const summary = page.locator("main summary");
      await summary.focus();
      await page.keyboard.press("Enter");
      const merchant = page.getByRole("combobox", {
        name: locale === "ar" ? "التجار" : "Merchants",
        exact: true,
      });
      await expect(merchant).toBeVisible();
      await merchant.fill("Fixture");
      await expect(page.getByRole("option")).toHaveCount(1);
      await merchant.press("Escape");
      await expect(merchant).toBeFocused();
      await page
        .getByRole("button", {
          name: locale === "ar" ? "مخصص" : "Custom",
          exact: true,
        })
        .click();
      const open = page.getByRole("button", {
        name:
          locale === "ar"
            ? "فتح التقويم: الفترة"
            : "Open calendar for Date range",
        exact: true,
      });
      await open.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const destination = await stage.getAttribute("href");
      if (!destination) throw new Error("Pipeline stage has no destination");
      await stage.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(
        new URL(destination, "http://localhost:3100").href,
      );
      expect(runtimeErrors).toEqual([]);
    });
  }
