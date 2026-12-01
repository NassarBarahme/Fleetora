import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { d2Screenshot } from "@/tests/d2-screenshots";

// OD-61: a session that ends sends the user to the app's own login, with a
// short AR/EN notice and a safe same-app return path. 403 never signs out.
const platformId = "10000000-0000-4000-8000-000000000001";
const companyUser = { id: "od61-user", name: "Expiry Reader", email: "reader@example.com", role: "COMPANY_ADMIN", orgId: "od61-company", company: { id: "od61-company", name: "Expiry Company", currency: "ILS" } };
const platformUser = { id: platformId, name: "Platform fixture", email: "platform@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null };
const noticeEn = "Your session ended, please sign in again";
const noticeAr = "انتهت الجلسة، سجّل الدخول مرة ثانية";

let backend: Server;
let platformSignin: boolean;
let sessionStatus: number;
let refreshStatus: number;
let refreshMessage: string;
let overviewStatus: number;
let staleAccessExpired: boolean;
let backendPaths: string[];

test.beforeAll(async () => {
  backend = createServer(async (request, response) => {
    request.resume();
    const pathname = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    backendPaths.push(pathname);
    response.setHeader("Content-Type", "application/json");
    const send = (status: number, body: unknown) => { response.writeHead(status); response.end(JSON.stringify(body)); };
    if (pathname === "/auth/signin") return send(200, { success: true, data: { accessToken: "od61-access", refreshToken: "od61-refresh", user: { id: platformSignin ? platformId : companyUser.id, role: platformSignin ? "PLATFORM_ADMIN" : "COMPANY_ADMIN" } } });
    if (pathname === "/platform/me") return send(200, { success: true, data: { userId: platformId, name: platformUser.name, email: platformUser.email } });
    if (pathname === "/auth/session" && staleAccessExpired && request.headers.authorization === "Bearer od61-stale-access") return send(401, { success: false, message: "Unauthorized" });
    if (pathname === "/auth/session") return sessionStatus === 200
      ? send(200, { success: true, data: platformSignin ? platformUser : companyUser })
      : send(sessionStatus, { success: false, message: "Unauthorized" });
    if (pathname === "/auth/refresh") return refreshStatus === 200
      ? send(200, { success: true, data: { accessToken: "od61-rotated-access", refreshToken: "od61-rotated-refresh" } })
      : send(refreshStatus, { success: false, message: refreshMessage });
    if (pathname === "/dashboard/overview") return send(overviewStatus, { success: false, message: overviewStatus === 403 ? "Forbidden" : "Unauthorized" });
    return send(503, { success: false });
  });
  await new Promise<void>((resolve, reject) => { backend.once("error", reject); backend.listen(3101, "127.0.0.1", resolve); });
});
test.afterAll(async () => { backend.closeAllConnections(); await new Promise<void>(resolve => backend.close(() => resolve())); });
test.beforeEach(() => {
  platformSignin = false;
  sessionStatus = 200;
  refreshStatus = 200;
  refreshMessage = "Unauthorized";
  overviewStatus = 503;
  staleAccessExpired = false;
  backendPaths = [];
});

async function withCredentials(page: Page) {
  await page.context().addCookies([
    { name: "fleetora_access", value: "od61-stale-access", url: "http://localhost:3100", httpOnly: true },
    { name: "fleetora_refresh", value: "od61-stale-refresh", url: "http://localhost:3100", httpOnly: true },
  ]);
}
async function signIn(page: Page) {
  await page.getByLabel(/Work email|البريد/).fill("reader@example.com");
  await page.getByLabel(/^(Password|كلمة المرور)$/).fill("Passw0rd");
  await page.locator("form").getByRole("button", { name: /^(Sign in|تسجيل الدخول)$/ }).click();
}
const gateCalls = (page: Page) => {
  const calls = { count: 0 };
  page.on("request", request => { if (new URL(request.url()).pathname === "/api/auth/session") calls.count += 1; });
  return calls;
};

test.describe("company app (/app)", () => {
  test("(a) an expired access token refreshes silently and stays on the page", async ({ page }) => {
    await withCredentials(page);
    staleAccessExpired = true;
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/app$/);
    expect(backendPaths).toContain("/auth/refresh");
    expect((await page.context().cookies()).find(cookie => cookie.name === "fleetora_access")?.value).toBe("od61-rotated-access");
  });

  for (const [label, message] of [["(b) refresh token expired", "Unauthorized"], ["(c) deactivated staff", "Access Denied: Account is inactive"], ["(c) suspended company", "Company session revoked"], ["(c) logout elsewhere", "Access Denied: Session expired"]] as const) {
    test(`${label}: goes to /login with the notice and returns to the page after sign-in`, async ({ page }) => {
      await withCredentials(page);
      sessionStatus = 401;
      refreshStatus = 401;
      refreshMessage = message;
      await page.goto("/app/team?tab=staff");
      await expect(page).toHaveURL("/login?reason=expired&next=%2Fapp%2Fteam%3Ftab%3Dstaff");
      await expect(page.getByRole("status").filter({ hasText: noticeEn })).toBeVisible();
      expect((await page.context().cookies()).filter(cookie => cookie.name.startsWith("fleetora_"))).toEqual([]);
      sessionStatus = 200;
      await signIn(page);
      await expect(page).toHaveURL("/app/team?tab=staff");
    });
  }

  test("(c) token mismatch is retried once under the lock, then signs in again", async ({ page }) => {
    const calls = gateCalls(page);
    await withCredentials(page);
    sessionStatus = 401;
    refreshStatus = 403;
    refreshMessage = "Access Denied: Token mismatch";
    await page.goto("/app/merchants");
    await expect(page).toHaveURL("/login?reason=expired&next=%2Fapp%2Fmerchants");
    await expect(page.getByText(noticeEn)).toBeVisible();
    expect(calls.count).toBe(2);
    expect(backendPaths.filter(path => path === "/auth/refresh")).toHaveLength(2);
  });

  test("(c) one ambiguous rejection that a retry resolves keeps the user signed in", async ({ page }) => {
    const calls = gateCalls(page);
    let attempt = 0;
    await page.route("**/api/auth/session", route => ++attempt === 1
      ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: "Session changed. Please retry." }) })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: companyUser }) }));
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/app$/);
    expect(calls.count).toBe(2);
  });

  test("(d) a background read that gets 401 on an open page goes to /login with the notice", async ({ page }) => {
    let ended = false;
    await page.route("**/api/auth/session", route => ended
      ? route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "Please sign in again." }) })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: companyUser }) }));
    await page.route("**/api/read", route => { ended = true; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "unauthenticated" }) }); });
    await page.goto("/app/merchants?view=all");
    await expect(page).toHaveURL("/login?reason=expired&next=%2Fapp%2Fmerchants%3Fview%3Dall");
    await expect(page.getByText(noticeEn)).toBeVisible();
  });

  test("(d)/(e) a server action that gets 401 returns the user to the same page after sign-in", async ({ page }) => {
    await withCredentials(page);
    await page.route("**/api/auth/session", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: companyUser }) }));
    overviewStatus = 401;
    await page.goto("/app");
    await expect(page).toHaveURL("/login?reason=expired&next=%2Fapp");
    await expect(page.getByText(noticeEn)).toBeVisible();
  });

  test("403 from the backend never signs the user out", async ({ page }) => {
    await withCredentials(page);
    const calls = gateCalls(page);
    await page.route("**/api/auth/session", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: companyUser }) }));
    overviewStatus = 403;
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect.poll(() => backendPaths.includes("/dashboard/overview")).toBe(true);
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/app$/);
    expect(calls.count).toBe(1);
    expect((await page.context().cookies()).filter(cookie => cookie.name.startsWith("fleetora_"))).toHaveLength(2);
  });

  test("a first visit without a session goes to /login without the notice", async ({ page }) => {
    await page.goto("/app/team");
    await expect(page).toHaveURL("/login?next=%2Fapp%2Fteam");
    await expect(page.getByText(noticeEn)).toHaveCount(0);
  });

  test("the session error screen offers the company login", async ({ page }) => {
    await page.route("**/api/auth/session", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.goto("/app");
    await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/login");
  });
});

test.describe("platform console (/platform)", () => {
  test("(b)/(c) an ended session goes to /platform/login and returns after sign-in", async ({ page }) => {
    await withCredentials(page);
    platformSignin = true;
    sessionStatus = 401;
    refreshStatus = 401;
    await page.goto("/platform/companies");
    await expect(page).toHaveURL("/platform/login?reason=expired&next=%2Fplatform%2Fcompanies");
    await expect(page.getByRole("heading", { name: "Platform sign in" })).toBeVisible();
    await expect(page.getByText(noticeEn)).toBeVisible();
    sessionStatus = 200;
    await signIn(page);
    await expect(page).toHaveURL("/platform/companies");
  });

  test("(c) token mismatch twice goes to /platform/login", async ({ page }) => {
    await withCredentials(page);
    platformSignin = true;
    sessionStatus = 401;
    refreshStatus = 403;
    refreshMessage = "Access Denied: Token mismatch";
    await page.goto("/platform/team");
    await expect(page).toHaveURL("/platform/login?reason=expired&next=%2Fplatform%2Fteam");
  });

  test("(d) a console request that gets 401 on an open page goes to /platform/login", async ({ page }) => {
    let ended = false;
    await page.route("**/api/auth/session", route => ended
      ? route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "Please sign in again." }) })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: platformUser }) }));
    await page.route("**/api/platform", route => { ended = true; return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ status: "unauthenticated" }) }); });
    await page.goto("/platform");
    await expect(page).toHaveURL("/platform/login?reason=expired&next=%2Fplatform");
    await expect(page.getByText(noticeEn)).toBeVisible();
  });

  test("403 from a console request never signs the user out", async ({ page }) => {
    const calls = gateCalls(page);
    await page.route("**/api/auth/session", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: platformUser }) }));
    let denied = 0;
    await page.route("**/api/platform", route => { denied += 1; return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ status: "forbidden" }) }); });
    await page.goto("/platform");
    await expect.poll(() => denied).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/platform$/);
    expect(calls.count).toBe(1);
  });

  test("the session error screen offers the platform login", async ({ page }) => {
    await page.route("**/api/auth/session", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.goto("/platform");
    await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/platform/login");
  });
});

test.describe("return path safety", () => {
  for (const next of ["https://evil.example/app", "//evil.example", "/\\evil.example", "/platform/companies", "/login", "javascript:alert(1)"]) {
    test(`company sign-in ignores next=${next}`, async ({ page }) => {
      await page.goto(`/login?reason=expired&next=${encodeURIComponent(next)}`);
      await signIn(page);
      await expect(page).toHaveURL(/\/app$/);
    });
  }
  for (const next of ["/app/team", "//evil.example", "/platform/login"]) {
    test(`platform sign-in ignores next=${next}`, async ({ page }) => {
      platformSignin = true;
      await page.goto(`/platform/login?reason=expired&next=${encodeURIComponent(next)}`);
      await signIn(page);
      await expect(page).toHaveURL(/\/platform$/);
    });
  }
  test("a platform account signing in on the company login never lands on a company page", async ({ page }) => {
    platformSignin = true;
    await page.goto("/login?reason=expired&next=%2Fapp%2Fteam");
    await signIn(page);
    await expect(page).toHaveURL(/\/platform$/);
  });
  for (const path of ["/login?reason=expired&next=%2Fapp", "/platform/login?reason=expired&next=%2Fplatform"]) {
    test(`the login page itself never redirects: ${path}`, async ({ page }) => {
      const calls = gateCalls(page);
      await withCredentials(page);
      sessionStatus = 401;
      refreshStatus = 401;
      await page.goto(path);
      await page.waitForTimeout(500);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
      expect(calls.count).toBe(0);
      await expect(page.getByText(noticeEn)).toBeVisible();
    });
  }
});

for (const locale of ["ar", "en"] as const) for (const width of [1440, 390]) {
  test(`OD-61 notice ${locale} ${width} on both login pages`, async ({ page, context }) => {
    await context.addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
    await page.setViewportSize({ width, height: 900 });
    for (const [route, name] of [["/login?reason=expired&next=%2Fapp", "login"], ["/platform/login?reason=expired&next=%2Fplatform", "platform-login"]] as const) {
      await page.goto(route);
      const notice = page.getByRole("status").filter({ hasText: locale === "ar" ? noticeAr : noticeEn });
      await expect(notice).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await d2Screenshot(page, `${name}-expired-${locale}-${width}`);
    }
  });
}
