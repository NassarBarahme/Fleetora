import { d2Screenshot } from "@/tests/d2-screenshots";
import { chooseSelect } from "@/tests/select-option";
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
const id = "10000000-0000-4000-8000-000000000001";
let server: Server, role: string, companyUser: boolean, writes: number;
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
            role,
            permissions: {
              manageTeam: role === "SUPER_ADMIN",
              manageCompanies:
                role === "SUPER_ADMIN" || role === "COMPANY_MANAGER",
              managePlans: role === "SUPER_ADMIN",
              manageBilling: role === "SUPER_ADMIN" || role === "BILLING",
              companyOperations: false,
              supportAccess: false,
            },
          },
        }),
      );
    if (path === "/platform/companies") {
      const query = new URL(req.url ?? "/", "http://fixture.invalid").searchParams;
      const status = query.get("status") ?? "";
      companyReads.push(status);
      if (failCompanyReads) return res.writeHead(503).end("{}");
      const items = status === "PENDING" ? [{ id, name: "Pending registration", phone: null, address: null, approvalStatus: "PENDING", suspended: false, status: "PENDING", rejectionReason: null, currency: "ILS", plan: "TRIAL", revision: 1 }] : [];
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
                role: "SUPER_ADMIN",
                active: true,
              },
            ],
            invitations: [],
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
    if (path === "/platform/invitations") {
      writes++;
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            id,
            role: input.role,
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
  role = "SUPER_ADMIN";
  companyUser = false;
  writes = 0;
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
  test(`OD-15 Super Admin invites staff in ${locale} without company navigation`, async ({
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
      .fill("support@example.invalid");
    await chooseSelect(page
      .getByLabel(locale === "ar" ? "دور المنصة" : "Platform role", {
        exact: true,
      })
      .first(), "SUPPORT");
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
  });
for (const roleName of ["COMPANY_MANAGER", "BILLING", "SUPPORT"])
  test(`OD-15 ${roleName} cannot manage platform staff`, async ({ page }) => {
    role = roleName;
    await page.goto("/platform/team");
    await expect(
      page.getByRole("heading", { name: "Platform team", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Send invitation", exact: true }),
    ).toHaveCount(0);
    expect(writes).toBe(0);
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

test("D2 overview preserves billing restrictions and does not read the company directory", async ({ page }) => {
  role = "BILLING";
  await page.goto("/platform");
  await expect(page.getByText("Company overview requires company access", { exact: true })).toBeVisible();
  expect(companyReads).toEqual([]);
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
