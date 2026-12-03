import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handlePlatform } from "./platform.route";
import { POST as activate } from "@/app/api/platform/activate/route";
import { formatPlanPercentage } from "./platform-analytics-contract";
const userId = "10000000-0000-4000-8000-000000000001";
let server: Server,
  oldApi: string | undefined,
  company: boolean,
  paths: string[],
  bodies: Record<string, unknown>,
  status: number,
  analytics: unknown,
  audit: unknown;
test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  server = createServer(async (req, res) => {
    paths.push(req.url ?? "");
    res.setHeader("Content-Type", "application/json");
    let text = "";
    for await (const chunk of req) text += chunk;
    if (text) bodies[`${req.method} ${req.url}`] = JSON.parse(text);
    if (req.url === "/auth/session")
      return res.end(
        JSON.stringify({
          success: true,
          data: {
            id: userId,
            name: "Fixture",
            email: null,
            role: company ? "COMPANY_ADMIN" : "PLATFORM_ADMIN",
            orgId: company ? userId : null,
            company: company
              ? { id: userId, name: "Company", currency: "ILS" }
              : null,
          },
        }),
      );
    if (status !== 200)
      return res
        .writeHead(status)
        .end(
          JSON.stringify({
            message:
              status === 409
                ? "Keep at least one active Super Admin"
                : "private infrastructure error",
          }),
        );
    if (req.url === "/platform/me")
      return res.end(
        JSON.stringify({
          success: true,
          data: { userId, name: "Fixture", email: null },
        }),
      );
    if (req.url?.startsWith("/platform/audit/actors"))
      return res.end(JSON.stringify({ success: true, data: { items: [{ id: userId, name: "Fixture" }] } }));
    if (req.url?.startsWith("/platform/audit"))
      return res.end(JSON.stringify({ success: true, data: audit }));
    if (req.url === "/platform/analytics/overview")
      return res.end(JSON.stringify({ success: true, data: analytics }));
    return res.end(JSON.stringify({ success: true, data: { accepted: true } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test port");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = oldApi;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(() => {
  audit = { items: [{ at: "2026-12-02T08:00:00.000Z", type: "TEAM", action: "PLATFORM_INVITATION_ACCEPTED", actor: { id: userId, name: "Fixture" }, company: null, reason: null, details: { member: { name: "Fixture", email: null } } }], page: 1, pageSize: 25, total: 1, hasNext: false };
  paths = [];
  bodies = {};
  company = false;
  status = 200;
  analytics = {
    timeZone: "Asia/Hebron", asOf: "2026-12-03T10:00:00Z",
    registrations: { status: "unavailable" },
    assignedPlans: { status: "ready", total: 1, groups: [{ planId: null, nameEn: null, nameAr: null, status: null, legacy: false, count: 1 }] },
  };
});
function request(
  input: unknown,
  origin = "http://localhost:3100",
  path = "/api/platform",
) {
  return new NextRequest(`http://localhost:3100${path}`, {
    method: "POST",
    headers: {
      Host: "localhost:3100",
      Origin: origin,
      Cookie: "fleetora_access=fixture",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
}
test("OD-15 platform route reads own identity and uses private responses", async () => {
  const response = await handlePlatform(request({ action: "me", userId }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    status: "ready",
    data: { userId, name: "Fixture", email: null },
  });
});
test("BR-049 analytics allows partial results and validates the company total", async () => {
  const response = await handlePlatform(request({ action: "overviewAnalytics", userId }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ status: "ready", data: analytics });
  expect(paths).toEqual(["/auth/session", "/platform/analytics/overview"]);
  analytics = { ...(analytics as object), assignedPlans: { status: "ready", total: 2, groups: [] } };
  const malformed = await handlePlatform(request({ action: "overviewAnalytics", userId }));
  expect(malformed.status).toBe(503);
  expect(await malformed.json()).toEqual({ status: "unavailable" });
});
test("BR-049 analytics rejects company sessions and unsupported inputs", async () => {
  expect((await handlePlatform(request({ action: "overviewAnalytics", userId, companyId: userId }))).status).toBe(400);
  company = true;
  expect((await handlePlatform(request({ action: "overviewAnalytics", userId }))).status).toBe(403);
  expect(paths).toEqual(["/auth/session"]);
});
test("BR-049 analytics preserves valid months when plan groups repeat a stable ID", async () => {
  analytics = {
    timeZone: "Asia/Hebron", asOf: "2026-11-30T22:00:00Z",
    registrations: { status: "ready", months: Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, "0")}`, count: 0, partial: index === 11,
    })) },
    assignedPlans: { status: "ready", total: 2, groups: Array.from({ length: 2 }, () => ({
      planId: userId, nameEn: "Basic", nameAr: "Basic", status: "ACTIVE", legacy: false, count: 1,
    })) },
  };
  const response = await handlePlatform(request({ action: "overviewAnalytics", userId }));
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.data.registrations.months).toHaveLength(12);
  expect(payload.data.assignedPlans).toEqual({ status: "unavailable" });
});
test("BR-049 plan shares retain nonzero and non-unanimous values near display bounds", () => {
  expect(formatPlanPercentage(1, 3, "en")).toBe("33.3%");
  expect(formatPlanPercentage(1, 5000, "en")).toBe("<0.1%");
  expect(formatPlanPercentage(4999, 5000, "en")).toBe(">99.9%");
  expect(formatPlanPercentage(5, 5, "en")).toBe("100%");
});
test("OD-55 forwards invitations and member updates without any role field", async () => {
  const id = "10000000-0000-4000-8000-000000000002";
  expect(
    (
      await handlePlatform(
        request({ action: "invite", email: "x@example.invalid", userId }),
      )
    ).status,
  ).toBe(200);
  expect(
    (await handlePlatform(request({ action: "update", id, active: false, userId })))
      .status,
  ).toBe(200);
  expect(bodies).toEqual({
    "POST /platform/invitations": { email: "x@example.invalid" },
    [`PATCH /platform/staff/${id}`]: { active: false },
  });
});
test("OD-55 rejects any platform role value before contacting the backend", async () => {
  const id = "10000000-0000-4000-8000-000000000002";
  for (const role of ["SUPER_ADMIN", "COMPANY_MANAGER", "BILLING", "SUPPORT", "COMPANY_ADMIN"]) {
    for (const input of [
      { action: "invite", email: "x@example.invalid", role, userId },
      { action: "update", id, role, active: true, userId },
    ])
      expect((await handlePlatform(request(input))).status).toBe(400);
  }
  expect(
    (await handlePlatform(request({ action: "update", id, userId }))).status,
  ).toBe(400);
  expect(paths).toEqual([]);
});
test("OD-15 rejects cross-origin, arbitrary paths, roles and changed identities", async () => {
  expect(
    (
      await handlePlatform(
        request({ action: "me", userId }, "https://evil.invalid"),
      )
    ).status,
  ).toBe(403);
  expect(paths).toEqual([]);
  expect(
    (await handlePlatform(request({ action: "../company/staff", userId })))
      .status,
  ).toBe(400);
  expect(
    (
      await handlePlatform(
        request({
          action: "invite",
          email: "x@example.invalid",
          role: "COMPANY_ADMIN",
          userId,
        }),
      )
    ).status,
  ).toBe(400);
  expect(
    (await handlePlatform(request({ action: "me", userId: "other" }))).status,
  ).toBe(409);
  expect(paths).toEqual(["/auth/session"]);
});
test("OD-15 company sessions cannot dispatch platform reads or writes", async () => {
  company = true;
  for (const action of ["me", "staff", "audit"])
    expect((await handlePlatform(request({ action, userId }))).status).toBe(
      403,
    );
  expect(
    (
      await handlePlatform(
        request({
          action: "invite",
          userId,
          email: "x@example.invalid",
        }),
      )
    ).status,
  ).toBe(403);
  expect(paths.every((path) => path === "/auth/session")).toBe(true);
});
test("OD-15 preserves last-admin rejection and hides upstream infrastructure errors", async () => {
  status = 409;
  const response = await handlePlatform(
    request({
      action: "update",
      userId,
      id: userId,
      active: false,
    }),
  );
  expect(await response.json()).toEqual({ status: "last-admin" });
  status = 500;
  const failed = await handlePlatform(request({ action: "me", userId }));
  expect(await failed.json()).toEqual({ status: "unavailable" });
});
test("OD-15 activation rejects query tokens, cross-origin and weak credentials without contacting backend", async () => {
  const input = {
    token: "a".repeat(64),
    name: "Owner",
    password: "StrongPass1",
  };
  expect(
    (
      await activate(
        request(input, "https://evil.invalid", "/api/platform/activate"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await activate(
        request(input, undefined, "/api/platform/activate?token=secret"),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await activate(
        request(
          { ...input, password: "weak" },
          undefined,
          "/api/platform/activate",
        ),
      )
    ).status,
  ).toBe(400);
  expect(paths).toEqual([]);
  const response = await activate(
    request(input, undefined, "/api/platform/activate"),
  );
  expect(await response.json()).toEqual({ status: "accepted" });
  expect(paths).toEqual(["/platform/invitations/accept"]);
});

test("BR-053/OD-80 audit reads forward only validated filters and accept only typed entries", async () => {
  const companyId = "30000000-0000-4000-8000-000000000001";
  const ok = await handlePlatform(request({ action: "audit", userId, page: 2, pageSize: 25, actorId: userId, type: "PAYMENTS", companyId, from: "2026-12-01", to: "2026-12-31", search: " قدس " }));
  expect(ok.status).toBe(200);
  expect(paths.at(-1)).toBe(`/platform/audit?page=2&pageSize=25&actorId=${userId}&companyId=${companyId}&type=PAYMENTS&from=2026-12-01&to=2026-12-31&search=${encodeURIComponent("قدس").replace(/%20/g, "+")}`);
  expect((await handlePlatform(request({ action: "audit", userId }))).status).toBe(200);
  expect(paths.at(-1)).toBe("/platform/audit?page=1&pageSize=25");
  for (const bad of [{ type: "PROFILE" }, { actorId: "owner" }, { from: "2026-02-30" }, { from: "2026-12-31", to: "2026-12-01" }, { pageSize: 101 }, { search: "x".repeat(101) }, { details: "{}" }]) {
    const auditReads = () => paths.filter((item) => item.startsWith("/platform/audit")).length;
    const before = auditReads();
    expect((await handlePlatform(request({ action: "audit", userId, ...bad }))).status).toBe(400);
    expect(auditReads()).toBe(before);
  }
  audit = { items: [{ id: userId, action: "PLATFORM_INVITATION_ACCEPTED", createdAt: "2026-12-02T08:00:00Z", details: { private: true } }] };
  expect((await handlePlatform(request({ action: "audit", userId }))).status).toBe(503);
  expect((await handlePlatform(request({ action: "auditActors", userId, search: "fix" }))).status).toBe(200);
  expect(paths.at(-1)).toBe("/platform/audit/actors?search=fix");
  expect((await handlePlatform(request({ action: "auditActors", userId, id: "x" }))).status).toBe(400);
});
