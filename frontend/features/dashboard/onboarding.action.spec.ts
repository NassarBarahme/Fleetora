import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { accessCookie } from "@/lib/auth/cookies.server";
import { onboardingForSession } from "./onboarding.server";
import { onboardingLinks, onboardingSteps, parseOnboarding } from "./onboarding-contract";

let backend: Server;
let originalApi: string | undefined;
let role: string;
let responseCompany: string;
let responseStatus: number;
let body: Record<string, unknown>;
let requests: { path: string; method: string; context: string | undefined }[];
const scope = { userId: "admin", companyId: "company-a" };
const jar = {
  get: (name: string) => (name === accessCookie ? { value: "fixture-access" } : undefined),
  set: () => undefined,
  delete: () => undefined,
};
const status = {
  steps: [
    { step: "HEADQUARTERS", done: true },
    { step: "PRICED_ZONE", done: false },
    { step: "DRIVER_APP", done: false },
    { step: "MERCHANT", done: true, progress: { activated: 1, invited: 3 } },
    { step: "FIRST_PARCEL", done: false },
  ],
  completed: 2,
  total: 5,
  dismissed: false,
  visible: true,
};

test.beforeAll(async () => {
  originalApi = process.env.FLEETORA_API_URL;
  backend = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    request.resume();
    requests.push({
      path,
      method: request.method ?? "",
      context: typeof request.headers["x-fleetora-company-context"] === "string" ? request.headers["x-fleetora-company-context"] : undefined,
    });
    if (path === "/auth/session") {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ success: true, data: {
        id: "admin", name: "Admin", email: null, role, orgId: "company-a",
        company: { id: "company-a", name: "Company", currency: "ILS" },
      } }));
      return;
    }
    response.writeHead(responseStatus, { "Content-Type": "application/json" }).end(JSON.stringify({
      success: responseStatus < 400,
      data: { companyId: responseCompany, ...body, secret: "must-not-leak" },
    }));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("Fixture address unavailable");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (originalApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = originalApi;
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
test.beforeEach(() => {
  role = "COMPANY_ADMIN";
  responseCompany = "company-a";
  responseStatus = 200;
  body = status;
  requests = [];
});

test("reads the checklist with the trusted company context and strips extra fields", async () => {
  const result = await onboardingForSession(jar, scope, "status");
  expect(result).toEqual({ status: "ready", data: status });
  expect(requests[1]).toEqual({ path: "/dashboard/onboarding", method: "GET", context: "company-a" });
  expect(JSON.stringify(result)).not.toContain("must-not-leak");
});
test("dismiss posts to the dismissal route and returns the updated checklist", async () => {
  body = { ...status, dismissed: true, visible: false };
  expect(await onboardingForSession(jar, scope, "dismiss")).toMatchObject({ status: "ready", data: { dismissed: true, visible: false } });
  expect(requests[1]).toMatchObject({ path: "/dashboard/onboarding/dismiss", method: "POST" });
});
for (const denied of ["ACCOUNTANT", "OPERATIONS", "WAREHOUSE"])
  test(`${denied} is refused before any checklist request`, async () => {
    role = denied;
    expect(await onboardingForSession(jar, scope, "status")).toEqual({ status: "forbidden" });
    expect(await onboardingForSession(jar, scope, "dismiss")).toEqual({ status: "forbidden" });
    expect(requests.filter((r) => r.path.startsWith("/dashboard"))).toHaveLength(0);
  });
test("a stale scope or a foreign-company response is never shown", async () => {
  expect(await onboardingForSession(jar, { ...scope, companyId: "company-b" }, "status")).toEqual({ status: "changed" });
  responseCompany = "company-b";
  expect(await onboardingForSession(jar, scope, "status")).toEqual({ status: "changed" });
});
test("backend 403 and failures map to safe states", async () => {
  responseStatus = 403;
  expect(await onboardingForSession(jar, scope, "status")).toEqual({ status: "forbidden" });
  responseStatus = 500;
  expect(await onboardingForSession(jar, scope, "status")).toEqual({ status: "unavailable" });
});

test("the five steps are fixed and each has one exact destination", () => {
  expect(onboardingSteps).toEqual(["HEADQUARTERS", "PRICED_ZONE", "DRIVER_APP", "MERCHANT", "FIRST_PARCEL"]);
  expect(onboardingLinks).toEqual({
    HEADQUARTERS: "/app/settings#headquarters",
    PRICED_ZONE: "/app/pricing",
    DRIVER_APP: "/app/drivers?group=APP_NOT_ACTIVATED",
    MERCHANT: "/app/merchants/new",
    FIRST_PARCEL: "/app/parcels/new",
  });
});
for (const [name, value] of [
  ["reordered steps", { ...status, steps: [status.steps[1], status.steps[0], ...status.steps.slice(2)] }],
  ["missing step", { ...status, steps: status.steps.slice(0, 4) }],
  ["completed mismatch", { ...status, completed: 4 }],
  ["visible while complete", { ...status, steps: status.steps.map((s) => ({ ...s, done: true })), completed: 5, visible: true }],
  ["negative progress", { ...status, steps: status.steps.map((s) => (s.step === "MERCHANT" ? { ...s, progress: { activated: -1, invited: 3 } } : s)) }],
  ["activated above invited", { ...status, steps: status.steps.map((s) => (s.step === "MERCHANT" ? { ...s, progress: { activated: 4, invited: 3 } } : s)) }],
  ["wrong total", { ...status, total: 6 }],
] as const)
  test(`malformed checklist is rejected: ${name}`, () => {
    expect(parseOnboarding(value)).toBeNull();
  });
