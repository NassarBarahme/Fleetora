import { d2Screenshot } from "@/tests/d2-screenshots";
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
const id = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
let server: Server, companyUser: boolean, writes: number;
let sent: Record<string, unknown>[];
let companyReads: string[], failCompanyReads: boolean;
let auditGate: Promise<void> | undefined, failAuditReads: boolean;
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
            name: "Platform fixture",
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
            name: "Platform fixture",
            email: "platform@example.invalid",
          },
        }),
      );
    if (path === "/platform/companies") {
      const query = new URL(req.url ?? "/", "http://fixture.invalid").searchParams;
      const status = query.get("status") ?? "";
      companyReads.push(status);
      if (failCompanyReads) return res.writeHead(503).end("{}");
      const items = status === "PENDING" ? [{ id, name: "Pending registration", phone: null, address: null, approvalStatus: "PENDING", suspended: false, status: "PENDING", rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, revision: 1 }] : [];
      return res.end(JSON.stringify({ success: true, data: { items, page: Number(query.get("page") ?? 1), hasNext: false } }));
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
    if (path === "/platform/audit") {
      if (auditGate) await auditGate;
      if (failAuditReads) return res.writeHead(503).end("{}");
      return res.end(JSON.stringify({ success: true, data: { items: [] } }));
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
  auditGate = undefined; failAuditReads = false;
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

for (const locale of ["ar", "en"] as const) for (const width of [1440, 390]) {
  test(`D2 platform navigation ${locale} ${width}`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/platform");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await d2Screenshot(page, `platform-${locale}-${width}`);
    const teamLink = page.getByRole("link", { name: locale === "ar" ? "الفريق" : "Team", exact: true });
    await expect(teamLink).toBeVisible();
    await teamLink.click();
    await expect(page).toHaveURL(/\/platform\/team$/);
    await expect(page.getByRole("heading", { name: locale === "ar" ? "فريق المنصة" : "Platform team", level: 1, exact: true })).toBeVisible();
    await expect(page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email", { exact: true })).toBeVisible();
    await expect(page.getByText(/دور المنصة|Platform role/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await d2Screenshot(page, `platform-team-${locale}-${width}`);
    await expect(page.getByText(locale === "ar" ? "منصة Fleetora" : "Fleetora Platform", { exact: true })).toBeVisible();
    expect(await page.getByRole("button", { name: locale === "ar" ? "تسجيل الخروج" : "Log out", exact: true }).count()).toBeLessThanOrEqual(1);
  });
}

test("D2 overview shows registration counts and review links without operational data", async ({ page }) => {
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: "Needs your attention (1)", exact: true })).toBeVisible();
  await expect(page.getByText("Pending registration", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review company", exact: true })).toHaveAttribute("href", `/platform/companies/${id}`);
  expect(companyReads).toEqual(["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"]);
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

test("D2 failed overview is a retryable error rather than zero company counts", async ({ page }) => {
  failCompanyReads = true;
  await page.goto("/platform");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Companies could not be loaded");
  await expect(page.getByRole("heading", { name: /Needs your attention/ })).toHaveCount(0);
  failCompanyReads = false;
  await page.getByRole("button", { name: "Refresh companies", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Needs your attention (1)", exact: true })).toBeVisible();
});

test("D2 audit loading and failure never claim an empty access history", async ({ page }) => {
  let release = () => {};
  auditGate = new Promise<void>(resolve => { release = resolve; });
  failAuditReads = true;
  try {
    await page.goto("/platform/team");
    const audit = page.getByRole("heading", { name: "Recent access changes", exact: true }).locator("..");
    await expect(audit.locator('[aria-busy="true"]')).toHaveCount(1);
    await expect(audit.getByText("No access changes yet", { exact: true })).toHaveCount(0);
    release();
    await expect(audit.getByRole("alert")).toContainText("Access changes could not be loaded");
    await expect(audit.getByText("No access changes yet", { exact: true })).toHaveCount(0);
    auditGate = undefined; failAuditReads = false;
    await audit.getByRole("button", { name: "Refresh access changes", exact: true }).click();
    await expect(audit.getByText("No access changes yet", { exact: true })).toBeVisible();
  } finally { release(); }
});
