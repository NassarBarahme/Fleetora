import { d2Screenshot } from "@/tests/d2-screenshots";
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
const id = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
let server: Server, companyUser: boolean, writes: number;
let sent: Record<string, unknown>[];
let companyReads: string[], failCompanyReads: boolean;
let overviewCompanyMode: "ready" | "empty" | "malformed" | "pending-error" | "portfolio" | "one";
let overviewAccessEvent: boolean;
let platformName: string;
let auditGate: Promise<void> | undefined, failAuditReads: boolean;
let attentionMode: "clear" | "rows" | "error";
let analyticsReads: number, registrationsUnavailable: boolean;
let analyticsGate: Promise<void> | undefined;
test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const path = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const input = raw ? JSON.parse(raw) : {};
    if (path === "/auth/signin")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            accessToken: "fixture-access",
            refreshToken: "fixture-refresh",
            user: {
              id,
              role: companyUser ? "COMPANY_ADMIN" : "PLATFORM_ADMIN",
            },
          },
        }),
      );
    if (path === "/platform/me" && companyUser)
      return res
        .writeHead(403)
        .end(JSON.stringify({ message: "Platform identity required" }));
    if (path === "/auth/session")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            id,
            name: platformName,
            email: "platform@example.invalid",
            role: companyUser ? "COMPANY_ADMIN" : "PLATFORM_ADMIN",
            orgId: companyUser ? id : null,
            company: companyUser
              ? { id, name: "Company fixture", currency: "ILS" }
              : null,
          },
        }),
      );
    if (path === "/platform/me")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            userId: id,
            name: platformName,
            email: "platform@example.invalid",
          },
        }),
      );
    if (path === "/platform/attention") {
      if (attentionMode === "error") return res.writeHead(503).end("{}");
      const zero = { READ_ONLY: 0, GRACE: 0, PENDING_APPROVAL: 0, EXPIRING_SOON: 0, NEAR_LIMIT: 0 };
      return res.end(JSON.stringify({ success: true, data: attentionMode === "rows"
        ? { asOf: "2026-12-09T10:00:00.000Z", expiryDays: 14, total: 2, counts: { ...zero, GRACE: 1, NEAR_LIMIT: 1 }, items: [
          { companyId: second, name: "Grace company", status: "ACTIVE", endsOn: "2026-12-05", reasons: ["GRACE"], nearLimit: [] },
          { companyId: id, name: "Near limit company", status: "ACTIVE", endsOn: null, reasons: ["NEAR_LIMIT"], nearLimit: ["drivers"] },
        ] }
        : { asOf: "2026-12-09T10:00:00.000Z", expiryDays: 14, total: 0, counts: zero, items: [] } }));
    }
    if (path === "/platform/companies") {
      const query = new URL(req.url ?? "/", "http://fixture.invalid").searchParams;
      const status = query.get("status") ?? "";
      companyReads.push(status);
      if (failCompanyReads || (status === "PENDING" && overviewCompanyMode === "pending-error")) return res.writeHead(503).end("{}");
      if (overviewCompanyMode === "malformed") return res.end(JSON.stringify({ success: true, data: { items: [] } }));
      if (overviewCompanyMode === "empty") return res.end(JSON.stringify({ success: true, data: { items: [], page: 1, hasNext: false, total: 0, counts: { ALL: 0, PENDING: 0, ACTIVE: 0, SUSPENDED: 0, REJECTED: 0 } } }));
      if (!status && query.get("pageSize") === "6") {
        const items = [{ id: second, name: "Recent company", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, currency: "ILS", createdAt: "2026-12-01T22:30:00Z", platformPlan: { nameAr: "الباقة الأساسية", nameEn: "Basic", version: 1 }, revision: 1 }];
        if (overviewCompanyMode === "one") return res.end(JSON.stringify({ success: true, data: { items, page: 1, pageSize: 6, hasNext: false, total: 1, counts: { ALL: 1, PENDING: 0, ACTIVE: 1, SUSPENDED: 0, REJECTED: 0 } } }));
        if (overviewCompanyMode === "portfolio") {
          const companies = [
            { name: "أطلس للتوصيل والخدمات اللوجستية", status: "ACTIVE" },
            { name: "Cedar Logistics", status: "PENDING" },
            { name: "وادي إكسبرس", status: "SUSPENDED" },
            { name: "Falcon Couriers", status: "REJECTED" },
            { name: "شركة المسار السريع", status: "ACTIVE" },
          ];
          for (const [index, company] of companies.entries()) {
            items.push({
              ...items[0], ...company, id: `10000000-0000-4000-8000-00000000000${index + 3}`,
              approvalStatus: company.status === "SUSPENDED" ? "ACTIVE" : company.status,
              suspended: company.status === "SUSPENDED",
              createdAt: `2026-11-${28 - index}T13:00:00Z`,
            });
          }
          return res.end(JSON.stringify({ success: true, data: { items, page: 1, pageSize: 6, hasNext: true, total: 842, counts: { ALL: 842, PENDING: 1, ACTIVE: 805, SUSPENDED: 24, REJECTED: 12 } } }));
        }
        return res.end(JSON.stringify({ success: true, data: { items, page: 1, pageSize: 6, hasNext: true, total: 42, counts: { ALL: 42, PENDING: 1, ACTIVE: 35, SUSPENDED: 4, REJECTED: 2 } } }));
      }
      const items = status === "PENDING" ? [{ id, name: "Pending registration", phone: null, address: null, approvalStatus: "PENDING", suspended: false, status: "PENDING", rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, revision: 1 }] : [];
      // OD-75: the API reports the total and the status-tab counts.
      return res.end(JSON.stringify({ success: true, data: { items, page: Number(query.get("page") ?? 1), pageSize: 25, hasNext: false, total: items.length, counts: { ALL: 1, PENDING: 1, ACTIVE: 0, SUSPENDED: 0, REJECTED: 0 } } }));
    }
    if (path === "/platform/staff")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            members: [
              {
                id,
                name: "Platform fixture",
                email: "platform@example.invalid",
                active: true,
              },
              {
                id: second,
                name: "Second Super Admin",
                email: "second@example.invalid",
                active: true,
              },
            ],
            invitations: [
              {
                id: second,
                email: "pending@example.invalid",
                state: "PENDING",
                expiresAt: "2026-12-01T10:00:00Z",
              },
            ],
          },
        }),
      );
    if (path === "/platform/analytics/overview") {
      analyticsReads++;
      if (analyticsGate) await analyticsGate;
      const total = overviewCompanyMode === "portfolio" ? 842 : overviewCompanyMode === "one" ? 1 : 0;
      const months = Array.from({ length: 12 }, (_, i) => ({
        month: new Date(Date.UTC(2026, i, 1)).toISOString().slice(0, 7),
        count: total === 842 ? [29, 43, 32, 56, 48, 65, 50, 63, 44, 62, 73, 21][i] : total === 1 && i === 11 ? 1 : 0,
        partial: i === 11,
      }));
      const groups = total === 842 ? [
        { planId: id, nameEn: "Professional", nameAr: "الاحترافية", status: "ACTIVE", legacy: false, count: 460 },
        { planId: second, nameEn: "Basic", nameAr: "الأساسية", status: "ACTIVE", legacy: false, count: 249 },
        { planId: "10000000-0000-4000-8000-000000000003", nameEn: "Legacy", nameAr: "الباقة القديمة", status: "ARCHIVED", legacy: true, count: 118 },
        { planId: null, nameEn: null, nameAr: null, status: null, legacy: false, count: 15 },
      ] : total === 1 ? [{ planId: second, nameEn: "Basic", nameAr: "الأساسية", status: "ACTIVE", legacy: false, count: 1 }] : [];
      return res.end(JSON.stringify({ success: true, data: {
        asOf: "2026-12-03T10:00:00Z", timeZone: "Asia/Hebron",
        registrations: registrationsUnavailable ? { status: "unavailable" } : { status: "ready", months },
        assignedPlans: { status: "ready", total, groups },
      } }));
    }
    if (path === "/platform/audit") {
      if (auditGate) await auditGate;
      if (failAuditReads) return res.writeHead(503).end("{}");
      const actions = ["PLATFORM_STAFF_CHANGED", "PLATFORM_INVITATION_ACCEPTED", "PLATFORM_INVITATION_ISSUED", "PLATFORM_INVITATION_REVOKED"];
      // OD-80: typed audit entries (no raw details or row ids).
      const items = overviewAccessEvent ? actions.map((action, index) => ({ at: `2026-12-02T0${7 - index}:00:00.000Z`, type: "TEAM", action, actor: { id, name: "Platform fixture" }, company: null, reason: null, details: { member: { name: "Second Super Admin", email: null } } })) : [];
      return res.end(JSON.stringify({ success: true, data: { items, page: 1, pageSize: 5, total: items.length, hasNext: false } }));
    }
    if (path === "/platform/invitations/accept") {
      writes++;
      return res.end(
        JSON.stringify({ success: true, data: { accepted: true } }),
      );
    }
    if (path === `/platform/staff/${second}` && req.method === "PATCH") {
      writes++;
      sent.push(input);
      return res.end(JSON.stringify({ success: true, data: { updated: true } }));
    }
    if (path === "/platform/invitations") {
      writes++;
      sent.push(input);
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            id,
            email: input.email,
            activationUrl: `https://example.invalid/platform/activate#token=${"a".repeat(64)}`,
            delivery: "EMAIL",
          },
        }),
      );
    }
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) =>
    server.listen(3101, "127.0.0.1", resolve),
  );
});
test.afterAll(
  () => new Promise<void>((resolve) => server.close(() => resolve())),
);
test.beforeEach(async ({ context }) => {
  companyUser = false;
  writes = 0;
  sent = [];
  companyReads = []; failCompanyReads = false;
  overviewCompanyMode = "ready";
  overviewAccessEvent = false;
  platformName = "Platform fixture";
  auditGate = undefined; failAuditReads = false;
  attentionMode = "clear";
  analyticsReads = 0; registrationsUnavailable = false; analyticsGate = undefined;
  await context.addCookies([
    {
      name: "fleetora_access",
      value: "fixture-access",
      url: "http://localhost:3100",
      httpOnly: true,
    },
    { name: "fleetora_locale", value: "en", url: "http://localhost:3100" },
  ]);
});
test("OD-15 has a separate platform login without company registration", async ({
  page,
}) => {
  await page.goto("/platform/login");
  await expect(
    page.getByRole("heading", { name: "Platform sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Create an account", exact: true }),
  ).toHaveCount(0);
});
test("OD-15 platform login reaches the console and rejects company credentials", async ({
  page,
}) => {
  companyUser = true;
  await page.goto("/platform/login");
  await page
    .getByLabel("Work email", { exact: true })
    .fill("platform@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("PlatformPass1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "We couldn't sign you in" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/platform\/login$/);
  companyUser = false;
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await page.getByLabel("Password", { exact: true }).fill("PlatformPass1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/platform$/);
  await expect(
    page.getByRole("heading", { name: "Platform overview", exact: true }),
  ).toBeVisible();
});
for (const locale of ["en", "ar"] as const)
  test(`OD-55 Super Admin invites a Super Admin in ${locale} without a role picker or company navigation`, async ({
    page,
    context,
  }) => {
    await context.addCookies([
      { name: "fleetora_locale", value: locale, url: "http://localhost:3100" },
    ]);
    await page.goto("/platform/team");
    await expect(
      page.getByRole("heading", {
        name: locale === "ar" ? "فريق المنصة" : "Platform team",
        level: 1,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: /^(Parcels|Merchants|Drivers|الطرود|التجار|السائقون)$/,
      }),
    ).toHaveCount(0);
    await page
      .getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email", {
        exact: true,
      })
      .fill("second@example.invalid");
    await expect(
      page.getByRole("heading", {
        name: locale === "ar" ? "دعوة مسؤول أعلى" : "Invite a Super Admin",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText(/دور المنصة|Platform role/)).toHaveCount(0);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await page
      .getByRole("button", {
        name: locale === "ar" ? "إرسال دعوة" : "Send invitation",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: locale === "ar" ? "نسخ رابط التفعيل" : "Copy activation link",
        exact: true,
      }),
    ).toBeVisible();
    expect(writes).toBe(1);
    expect(sent).toEqual([{ email: "second@example.invalid" }]);
  });
for (const locale of ["en", "ar"] as const)
  test(`OD-55 team list has no role column or badge and deactivates a Super Admin in ${locale}`, async ({
    page,
    context,
  }) => {
    await context.addCookies([
      { name: "fleetora_locale", value: locale, url: "http://localhost:3100" },
    ]);
    await page.goto("/platform/team");
    const member = page.getByRole("form", { name: "Second Super Admin" });
    await expect(member).toBeVisible();
    await expect(page.getByText("pending@example.invalid", { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(
      /Support|Billing|Company manager|Platform role|الدعم|الفوترة|مدير الشركات|دور المنصة/,
    );
    await expect(page.getByRole("combobox")).toHaveCount(0);
    const save = member.getByRole("button", {
      name: locale === "ar" ? "حفظ التغييرات" : "Save changes",
      exact: true,
    });
    await expect(save).toBeDisabled();
    await member
      .getByRole("checkbox", { name: locale === "ar" ? "نشط" : "Active", exact: true })
      .uncheck();
    await save.click();
    await expect.poll(() => sent).toEqual([{ active: false }]);
  });
test("OD-15 company identity cannot enter the platform console", async ({
  page,
}) => {
  companyUser = true;
  await page.goto("/platform/team");
  await expect(
    page.getByRole("alert").filter({ hasText: "Platform access required" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Platform team", exact: true }),
  ).toHaveCount(0);
});
test("OD-15 activation keeps credentials out of URL requests and requires matching passwords", async ({
  page,
}) => {
  const leaks: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("a".repeat(64))) leaks.push(request.url());
  });
  await page.goto(`/platform/activate#token=${"a".repeat(64)}`);
  await page.getByLabel("Full name", { exact: true }).fill("Platform owner");
  await page.getByLabel("Password", { exact: true }).fill("PlatformPass1");
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("PlatformPass1");
  await page
    .getByRole("button", { name: "Activate account", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Platform sign in", exact: true }),
  ).toBeVisible();
  expect(leaks).toEqual([]);
  expect(writes).toBe(1);
});

for (const locale of ["ar", "en"] as const) for (const width of [1920, 1440, 1024, 390]) {
  test(`D2 platform navigation ${locale} ${width}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/platform");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await d2Screenshot(page, `platform-${locale}-${width}`);
    const header = page.getByRole("banner");
    const brand = header.getByRole("link", { name: locale === "ar" ? "منصة Fleetora" : "Fleetora Platform", exact: true });
    const menu = header.getByRole("button", { name: locale === "ar" ? "فتح قائمة التنقل" : "Open navigation" });
    const nav = page.getByRole("navigation", { name: locale === "ar" ? "تنقل المنصة" : "Platform navigation" });
    const account = header.getByRole("button", { name: locale === "ar" ? "قائمة المستخدم" : "User menu" });
    const language = header.getByRole("button", { name: locale === "ar" ? "اللغة" : "Language", exact: true });
    const headerBox = (await header.boundingBox())!;
    const brandBox = (await brand.boundingBox())!;
    const contentBox = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(headerBox.height).toBeGreaterThanOrEqual(64);
    expect(headerBox.height).toBeLessThanOrEqual(72);
    const start = (box: { x: number; width: number }) => locale === "ar" ? box.x + box.width : box.x;
    expect(Math.abs(start(brandBox) - start(contentBox))).toBeLessThan(1);

    await account.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: locale === "ar" ? "تسجيل الخروج" : "Log out" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();

    if (width === 390) {
      await expect(nav).toBeHidden();
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toBeFocused();
      await page.keyboard.press("Enter");
    }
    await expect(nav.getByRole("link")).toHaveText(locale === "ar" ? ["نظرة عامة", "الشركات", "الباقات", "الفريق", "سجل التدقيق"] : ["Overview", "Companies", "Plans", "Team", "Audit log"]);
    await expect(nav.getByRole("link", { name: locale === "ar" ? "نظرة عامة" : "Overview", exact: true })).toHaveAttribute("aria-current", "page");
    const teamLink = nav.getByRole("link", { name: locale === "ar" ? "الفريق" : "Team", exact: true });
    await expect(teamLink).toBeVisible();
    await teamLink.click();
    await expect(page).toHaveURL(/\/platform\/team$/);
    await expect(page.getByRole("heading", { name: locale === "ar" ? "فريق المنصة" : "Platform team", level: 1, exact: true })).toBeVisible();
    await expect(page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email", { exact: true })).toBeVisible();
    await expect(page.getByText(/دور المنصة|Platform role/)).toHaveCount(0);
    if (width === 390) {
      await expect(page.getByRole("dialog")).toBeHidden();
      await menu.click();
    }
    await expect(teamLink).toHaveAttribute("aria-current", "page");
    if (width === 390) await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await d2Screenshot(page, `platform-team-${locale}-${width}`);
    await expect(page.getByText(locale === "ar" ? "منصة Fleetora" : "Fleetora Platform", { exact: true })).toBeVisible();
    expect(await page.getByRole("button", { name: locale === "ar" ? "تسجيل الخروج" : "Log out", exact: true }).count()).toBeLessThanOrEqual(1);
    await language.click();
    await page.getByRole("menuitemradio", { name: locale === "ar" ? "التبديل إلى الإنجليزية" : "Switch language to Arabic" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "ltr" : "rtl");
    await expect(page).toHaveURL(/\/platform\/team$/);
  });
}

test("D2 overview shows registration counts and review links without operational data", async ({ page }) => {
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: "Needs your attention (1)", exact: true })).toBeVisible();
  await expect(page.getByText("Pending registration", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review company Pending registration", exact: true })).toHaveAttribute("href", `/platform/companies/${id}`);
  await expect(page.getByRole("region", { name: "Total companies", exact: true })).toContainText("42");
  const recent = page.getByRole("table", { name: "Recent companies" });
  await expect(recent.getByRole("link", { name: "Recent company" })).toHaveAttribute("href", `/platform/companies/${second}`);
  await expect(recent).toContainText("02/12/2026");
  expect(companyReads).toEqual(["", "PENDING"]);
  expect(writes).toBe(0);
  await expect(page.getByText(/COD|Revenue|Parcels|Merchant balance/)).toHaveCount(0);
  await page.getByRole("button", { name: "User menu", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toContainText("Super Admin");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Log out", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "User menu", exact: true })).toBeFocused();
});

test("needs-attention inbox lists subscription and limit reasons and links each row to the company", async ({ page }) => {
  attentionMode = "rows";
  await page.goto("/platform");
  const card = page.getByRole("region", { name: "Subscriptions and limits (2)", exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByText("Grace company")).toBeVisible();
  await expect(card.getByText("In grace period")).toBeVisible();
  await expect(card.getByText("Near a plan limit")).toBeVisible();
  await expect(card.getByText("Drivers")).toBeVisible();
  await expect(card.getByRole("link", { name: "Open Grace company" })).toHaveAttribute("href", `/platform/companies/${second}?tab=subscription`);
  await expect(card.getByRole("link", { name: "Open Near limit company" })).toHaveAttribute("href", `/platform/companies/${id}?tab=usage`);
  expect(writes).toBe(0);
});

test("needs-attention inbox shows a clear state and a separate error without hiding the rest of the overview", async ({ page }) => {
  await page.goto("/platform");
  await expect(page.getByText("No company is near its subscription end or plan limits.")).toBeVisible();
  attentionMode = "error";
  await page.getByRole("button", { name: "Refresh overview", exact: true }).click();
  await expect(page.getByText("Subscriptions and limits could not be loaded")).toBeVisible();
  await expect(page.getByRole("region", { name: "Total companies", exact: true })).toContainText("42");
});

test("D2 failed overview is a retryable error rather than zero company counts", async ({ page }) => {
  failCompanyReads = true;
  await page.goto("/platform");
  await expect(page.getByText("Company totals could not be loaded")).toBeVisible();
  await expect(page.getByText("No team access changes yet")).toBeVisible();
  await expect(page.getByRole("region", { name: "Total companies", exact: true })).toHaveCount(0);
  failCompanyReads = false;
  await page.getByRole("button", { name: "Refresh overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Needs your attention (1)", exact: true })).toBeVisible();
});

test("platform overview keeps its company data when pending and audit panels fail", async ({ page }) => {
  overviewCompanyMode = "pending-error";
  failAuditReads = true;
  await page.goto("/platform");
  await expect(page.getByText("Pending approvals could not be loaded")).toBeVisible();
  await expect(page.getByText("Team access changes could not be loaded")).toBeVisible();
  await expect(page.getByRole("table", { name: "Recent companies" })).toContainText("Recent company");
  await expect(page.getByRole("region", { name: "Total companies", exact: true })).toContainText("42");
});

test("platform overview distinguishes confirmed empty from malformed company data", async ({ page }) => {
  overviewCompanyMode = "empty";
  await page.goto("/platform");
  await expect(page.getByText("No pending approvals", { exact: true })).toBeVisible();
  await expect(page.getByText("No companies registered yet")).toBeVisible();
  expect(companyReads).toEqual([""]);
  overviewCompanyMode = "malformed";
  await page.getByRole("button", { name: "Refresh overview" }).click();
  await expect(page.getByText("Company totals could not be loaded")).toBeVisible();
  await expect(page.getByText("No pending approvals", { exact: true })).toHaveCount(0);
});

for (const locale of ["en", "ar"] as const) for (const width of [1920, 1440, 1024, 390]) {
  test(`platform overview dashboard ${locale} ${width}`, async ({ page, context }) => {
    const ar = locale === "ar";
    overviewCompanyMode = "portfolio";
    overviewAccessEvent = true;
    platformName = ar ? "سميرة حداد الخطيب" : "Samira Haddad Al-Khatib";
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/platform");

    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    const kpis = page.getByRole("region", { name: ar ? "إجماليات الشركات" : "Company totals", exact: true }).getByRole("region");
    await expect(kpis).toHaveCount(5);
    for (const [index, count] of ["842", "805", "1", "12", "24"].entries()) {
      await expect(kpis.nth(index)).toContainText(count);
    }
    const sizes = await kpis.evaluateAll(elements => elements.map(element => ({ width: element.clientWidth, height: element.clientHeight })));
    expect(Math.max(...sizes.map(size => size.width)) - Math.min(...sizes.map(size => size.width))).toBeLessThanOrEqual(1);
    expect(Math.max(...sizes.map(size => size.height)) - Math.min(...sizes.map(size => size.height))).toBeLessThanOrEqual(1);
    expect((await page.getByRole("main").boundingBox())?.width).toBe(Math.min(width, 1536));
    if (width >= 1440) {
      const name = page.getByRole("banner").getByText(platformName, { exact: true });
      await expect(name).toBeVisible();
      expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await expect(page.getByText(ar ? "تغيير صلاحيات موظف" : "Staff access changed", { exact: true })).toBeVisible();
    await expect(page.getByText("must not render")).toHaveCount(0);
    const recent = page.getByRole("region", { name: ar ? "أحدث الشركات" : "Recent companies", exact: true }).first();
    await expect(recent).toContainText(ar ? "الباقة الأساسية" : "Basic");
    await expect(recent).toContainText("02/12/2026");
    const registrations = page.getByRole("region", { name: ar ? "تسجيل الشركات" : "Company registrations", exact: true });
    const distribution = page.getByRole("region", { name: ar ? "الشركات حسب الباقة المعيّنة" : "Companies by assigned plan", exact: true });
    await expect(registrations.getByText(ar ? "شهر غير مكتمل" : "Partial month", { exact: false }).first()).toBeVisible();
    await expect(distribution.getByText(ar ? "الاحترافية" : "Professional", { exact: true })).toBeVisible();
    await expect(distribution.getByText("460", { exact: true })).toBeVisible();
    await expect(distribution.getByText("842", { exact: true })).toBeVisible();
    const legend = distribution.locator("dl");
    expect(await legend.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
    expect(analyticsReads).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await d2Screenshot(page, `platform-overview-${locale}-${width}`);
    if (locale === "en" && width === 1920) {
      for (const section of [registrations, distribution]) {
        const chart = section.getByRole("application");
        await chart.focus();
        await expect(chart).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect(section.getByRole("status")).toBeVisible();
      }
    }
    await registrations.getByText(ar ? "عرض الأعداد الشهرية" : "View monthly counts", { exact: true }).click();
    await expect(registrations.getByRole("row")).toHaveCount(13);
    const link = recent.getByRole("link", { name: "Recent company" });
    await link.focus();
    await expect(link).toBeFocused();
    await link.press("Enter");
    // The isolated dev server may compile the detail route on this first navigation.
    await expect(page).toHaveURL(new RegExp(`/platform/companies/${second}$`), { timeout: 12_000 });
  });
}

for (const [locale, width] of [["en", 1440], ["ar", 390]] as const) {
  test(`platform overview compact and partial states ${locale} ${width}`, async ({ page, context }) => {
    const ar = locale === "ar";
    const refresh = page.getByRole("button", { name: ar ? "تحديث النظرة العامة" : "Refresh overview" });
    const attention = page.getByRole("region", { name: ar ? "تحتاج إلى انتباهك" : "Needs your attention", exact: true });
    const allClear = attention.getByText(ar ? "لا توجد طلبات بانتظار الموافقة" : "No pending approvals", { exact: true });
    const activity = page.getByRole("region", { name: ar ? "أحدث تغييرات وصول الفريق" : "Recent team access", exact: true });
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    overviewCompanyMode = "empty";
    await page.goto("/platform");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 12_000 });
    await expect(allClear).toBeVisible();
    expect((await attention.boundingBox())?.height).toBeLessThanOrEqual(64);
    await d2Screenshot(page, `platform-overview-${locale}-${width}-empty`);

    let release = () => {};
    auditGate = new Promise<void>(resolve => { release = resolve; });
    overviewCompanyMode = "one";
    failAuditReads = true;
    try {
      await refresh.click();
      await expect(page.getByRole("link", { name: "Recent company" })).toBeVisible();
      await expect(activity.getByRole("status")).toBeVisible();
      await d2Screenshot(page, `platform-overview-${locale}-${width}-loading`, { waitForSettled: false });
      release();
      await expect(activity.getByRole("alert")).toBeVisible();
      await expect(allClear).toBeVisible();
      await d2Screenshot(page, `platform-overview-${locale}-${width}-error`);

      failAuditReads = false;
      await refresh.click();
      await expect(activity.getByText(ar ? "لا توجد تغييرات وصول للفريق بعد" : "No team access changes yet")).toBeVisible();
      await d2Screenshot(page, `platform-overview-${locale}-${width}-one-company`);
    } finally {
      release();
    }
  });
}

test("BR-049 analytics refreshes once and preserves plan data after a partial failure", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  overviewCompanyMode = "empty";
  await page.goto("/platform");
  await expect(page.getByText("No companies to show.", { exact: true })).toBeVisible();
  await expect(page.getByText("No company registrations in this period.", { exact: true })).toBeVisible();
  expect(analyticsReads).toBe(1);
  overviewCompanyMode = "one";
  registrationsUnavailable = true;
  let release = () => {};
  analyticsGate = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.getByRole("button", { name: "Refresh overview" }).click();
    await expect(page.getByText("Loading assigned plans…", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Recent company" })).toBeVisible();
    release();
    await expect(page.getByText("Company registration analytics could not be loaded.", { exact: true })).toBeVisible();
    await expect(page.getByText("100%", { exact: true })).toBeVisible();
    const registrations = page.getByRole("region", { name: "Company registrations", exact: true });
    const plans = page.getByRole("region", { name: "Companies by assigned plan", exact: true });
    expect((await registrations.boundingBox())!.height).toBeLessThan((await plans.boundingBox())!.height);
    await d2Screenshot(page, "platform-overview-en-1440-analytics-partial");
    expect(analyticsReads).toBe(2);
  } finally { release(); }
});

test("OD-81 the Team page links to the audit log instead of keeping its own access list", async ({ page }) => {
  await page.goto("/platform/team");
  const link = page.getByRole("link", { name: "View in audit log", exact: true });
  await expect(link).toHaveAttribute("href", "/platform/audit?type=TEAM");
  await expect(page.getByRole("heading", { name: "Access changes", exact: true })).toBeVisible();
  await expect(page.getByText("Recent access changes", { exact: true })).toHaveCount(0);
});
