import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handlePlatform } from "@/features/platform/platform.route";
import { planDispatch } from "./plan-operations";
import { subscriptionDispatch, subscriptionError, validSubscriptionData } from "./subscription-operations";
import { effectiveRaised, isSubscription, minorDigits, validPaymentAmount } from "./subscription-contract";

const userId = "10000000-0000-4000-8000-000000000001";
const companyId = "30000000-0000-4000-8000-000000000001";
const planId = "20000000-0000-4000-8000-000000000001";
const recordId = "40000000-0000-4000-8000-000000000001";
const subscription = {
  companyId,
  currency: "JOD",
  today: "2026-12-01",
  current: { sequence: 2, planId, versionId: "20000000-0000-4000-8000-000000000002", nameAr: "الأساسية", nameEn: "Basic", version: 1, legacy: false, planStatus: "ACTIVE", startsOn: "2026-12-01", endsOn: "2027-11-30", ended: false, phase: "ACTIVE", graceEndsOn: null, readOnlySince: null },
  limits: {
    plan: { maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 },
    effective: { maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: null },
  },
  assignments: [
    { id: "a2", sequence: 2, from: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, to: { nameAr: "الأساسية", nameEn: "Basic", version: 1 }, startsOn: "2026-12-01", endsOn: "2027-11-30", reason: "Upgrade", actorName: "Owner", system: false, createdAt: "2026-12-01T08:00:00Z" },
    { id: "a1", sequence: 1, from: null, to: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, startsOn: "2026-01-16", endsOn: null, reason: "Initial plan link (OD-57)", actorName: null, system: true, createdAt: "2026-01-16T08:00:00Z" },
  ],
  exceptions: [
    { id: recordId, limitKey: "maxDrivers", value: 12, reason: "Pilot", endsOn: null, state: "ACTIVE", revision: 1, createdByName: "Owner", createdAt: "2026-12-01T08:00:00Z", removedAt: null, removedByName: null },
  ],
  payments: [
    { id: recordId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "150.250", currency: "JOD", note: "Bank transfer", revision: 1, recordedByName: "Owner", createdAt: "2026-12-01T08:00:00Z", voidedAt: null, voidedByName: null, voidReason: null },
  ],
};

test.describe("OD-62..OD-68 subscription request allowlist", () => {
  test("maps each action to its backend route with only allowlisted fields", () => {
    expect(subscriptionDispatch({ action: "subscription", companyId })).toEqual({ path: `platform/companies/${companyId}/subscription`, method: "GET" });
    expect(subscriptionDispatch({ action: "assignPlan", companyId, planId, endsOn: "2027-11-30", reason: " Upgrade ", expectedSequence: 2 }))
      .toEqual({ path: `platform/companies/${companyId}/subscription/assignments`, method: "POST", body: { planId, endsOn: "2027-11-30", reason: "Upgrade", expectedSequence: 2 } });
    expect(subscriptionDispatch({ action: "assignPlan", companyId, planId, endsOn: null, reason: "Back to Legacy", expectedSequence: 3 })?.body)
      .toEqual({ planId, endsOn: null, reason: "Back to Legacy", expectedSequence: 3 });
    expect(subscriptionDispatch({ action: "addException", companyId, limitKey: "maxDrivers", value: null, reason: "Pilot", endsOn: null })?.body)
      .toEqual({ limitKey: "maxDrivers", value: null, reason: "Pilot", endsOn: null });
    expect(subscriptionDispatch({ action: "removeException", companyId, id: recordId, revision: 1 }))
      .toEqual({ path: `platform/companies/${companyId}/subscription/exceptions/${recordId}/remove`, method: "POST", body: { revision: 1 } });
    expect(subscriptionDispatch({ action: "recordPayment", companyId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "150.250", currency: "JOD", note: "" })?.body)
      .toEqual({ periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "150.250", currency: "JOD", note: null });
    expect(subscriptionDispatch({ action: "voidPayment", companyId, id: recordId, revision: 1, reason: "Duplicate" }))
      .toEqual({ path: `platform/companies/${companyId}/subscription/payments/${recordId}/void`, method: "POST", body: { revision: 1, reason: "Duplicate" } });
  });
  for (const [label, input] of [
    ["an extra start date (OD-65)", { action: "assignPlan", companyId, planId, reason: "r", expectedSequence: 1, startsOn: "2026-12-01" }],
    ["a malformed company id", { action: "subscription", companyId: "../plans" }],
    ["a blank reason", { action: "assignPlan", companyId, planId, reason: "  ", expectedSequence: 1 }],
    ["a non-date end", { action: "assignPlan", companyId, planId, endsOn: "30/11/2027", reason: "r", expectedSequence: 1 }],
    ["a stale-check sequence of 0", { action: "assignPlan", companyId, planId, reason: "r", expectedSequence: 0 }],
    ["an unknown limit", { action: "addException", companyId, limitKey: "storage", value: 5, reason: "r" }],
    ["a fractional limit", { action: "addException", companyId, limitKey: "maxDrivers", value: 5.5, reason: "r" }],
    ["a numeric amount", { action: "recordPayment", companyId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: 10, currency: "ILS" }],
    ["too many decimals for the currency", { action: "recordPayment", companyId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "10.123", currency: "ILS" }],
    ["an unsupported currency", { action: "recordPayment", companyId, periodFrom: "2026-12-01", periodTo: "2026-12-31", amount: "10", currency: "GBP" }],
    ["a reversed period", { action: "recordPayment", companyId, periodFrom: "2026-12-31", periodTo: "2026-12-01", amount: "10", currency: "ILS" }],
    ["a void without a reason", { action: "voidPayment", companyId, id: recordId, revision: 1, reason: "" }],
  ] as const) {
    test(`rejects ${label} before calling the backend`, () => {
      expect(subscriptionDispatch(input as Record<string, unknown>)).toBeNull();
    });
  }
  test("UX-01: the plan picker searches active plans on the server", () => {
    expect(planDispatch({ action: "plans", status: "ACTIVE", search: "أساسية" }))
      .toEqual({ path: `platform/plans?${new URLSearchParams({ status: "ACTIVE", search: "أساسية" })}`, method: "GET" });
    expect(planDispatch({ action: "plans", status: "ACTIVE", search: "x".repeat(101) })).toBeNull();
    expect(planDispatch({ action: "plans", status: "ACTIVE" })).toEqual({ path: "platform/plans?status=ACTIVE", method: "GET" });
  });
});

test.describe("OD-62..OD-68 subscription response contract", () => {
  test("accepts the subscription view and its write results", () => {
    expect(isSubscription(subscription)).toBe(true);
    expect(validSubscriptionData("subscription", subscription)).toBe(true);
    expect(validSubscriptionData("addException", { ...subscription, exception: subscription.exceptions[0] })).toBe(true);
    expect(validSubscriptionData("recordPayment", { ...subscription, payment: subscription.payments[0] })).toBe(true);
  });
  test("rejects malformed money, unknown limits and missing history", () => {
    expect(isSubscription({ ...subscription, payments: [{ ...subscription.payments[0], amount: 150.25 }] })).toBe(false);
    expect(isSubscription({ ...subscription, payments: [{ ...subscription.payments[0], currency: "GBP" }] })).toBe(false);
    expect(isSubscription({ ...subscription, exceptions: [{ ...subscription.exceptions[0], limitKey: "storage" }] })).toBe(false);
    expect(isSubscription({ ...subscription, assignments: undefined })).toBe(false);
    expect(isSubscription({ ...subscription, limits: { plan: subscription.limits.plan } })).toBe(false);
  });
  test("maps server rule messages to their own client statuses", () => {
    expect(subscriptionError(409, "Archived plans cannot be assigned")).toBe("archived-plan");
    expect(subscriptionError(409, "Subscription changed; reload and try again")).toBe("stale");
    expect(subscriptionError(409, "An exception for this limit already exists")).toBe("exception-exists");
    expect(subscriptionError(400, "Legacy has no end date")).toBe("legacy-end");
    expect(subscriptionError(400, "An exception can only raise a limit")).toBe("not-raised");
    expect(subscriptionError(400, "This limit is already unlimited")).toBe("already-unlimited");
    expect(subscriptionError(400, "Something else")).toBeUndefined();
  });
  test("OD-66: shows a raised limit only where the exception changes it; amounts follow the currency digits", () => {
    expect(effectiveRaised(subscription.limits, "maxDrivers")).toBe(true);
    expect(effectiveRaised(subscription.limits, "maxStaffUsers")).toBe(false);
    expect(effectiveRaised(subscription.limits, "maxMerchants")).toBe(false);
    expect(effectiveRaised(subscription.limits, "maxParcelsPerMonth")).toBe(true);
    expect(minorDigits("JOD")).toBe(3);
    expect(validPaymentAmount("150.250", "JOD")).toBe(true);
    expect(validPaymentAmount("150.25", "ILS")).toBe(true);
    for (const [value, currency] of [["0", "ILS"], ["0.00", "USD"], ["150.250", "ILS"], ["-1", "EUR"], ["1e3", "ILS"], ["", "ILS"]])
      expect(validPaymentAmount(value, currency), `${value} ${currency}`).toBe(false);
  });
});

test.describe("BFF route", () => {
  let server: Server, oldApi: string | undefined, seen: { path: string; body: unknown }[], reply: { status: number; body: unknown };
  test.beforeAll(async () => {
    oldApi = process.env.FLEETORA_API_URL;
    server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/auth/session") return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Owner", email: "o@example.invalid", role: "PLATFORM_ADMIN", orgId: null, company: null } }));
      seen.push({ path: req.url ?? "", body: raw ? JSON.parse(raw) : null });
      res.writeHead(reply.status).end(JSON.stringify(reply.body));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test address");
    process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}/`;
  });
  test.beforeEach(() => { seen = []; reply = { status: 200, body: { success: true, data: subscription } }; });
  test.afterAll(async () => {
    if (oldApi === undefined) delete process.env.FLEETORA_API_URL; else process.env.FLEETORA_API_URL = oldApi;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const call = (body: Record<string, unknown>) => handlePlatform(new NextRequest("http://localhost:3100/api/platform", {
    method: "POST", body: JSON.stringify({ userId, ...body }),
    headers: { origin: "http://localhost:3100", host: "localhost:3100", cookie: "fleetora_access=a" },
  }));
  test("forwards a valid read and returns the validated view", async () => {
    const response = await call({ action: "subscription", companyId });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ready", data: subscription });
    expect(seen.map((s) => s.path)).toEqual([`/platform/companies/${companyId}/subscription`]);
  });
  test("returns a specific status for a rule rejection and 409 for a stale edit", async () => {
    reply = { status: 409, body: { success: false, message: "Archived plans cannot be assigned" } };
    let response = await call({ action: "assignPlan", companyId, planId, reason: "r", expectedSequence: 1 });
    expect([response.status, (await response.json()).status]).toEqual([409, "archived-plan"]);
    reply = { status: 409, body: { success: false, message: "Subscription changed; reload and try again" } };
    response = await call({ action: "assignPlan", companyId, planId, reason: "r", expectedSequence: 1 });
    expect([response.status, (await response.json()).status]).toEqual([409, "stale"]);
    reply = { status: 400, body: { success: false, message: "Legacy has no end date" } };
    response = await call({ action: "assignPlan", companyId, planId, endsOn: "2027-01-01", reason: "r", expectedSequence: 1 });
    expect([response.status, (await response.json()).status]).toEqual([400, "legacy-end"]);
  });
  test("rejects an invalid operation without contacting the backend and a malformed view as unavailable", async () => {
    expect((await call({ action: "recordPayment", companyId, periodFrom: "x", periodTo: "2026-12-31", amount: "1", currency: "ILS" })).status).toBe(400);
    expect(seen).toEqual([]);
    reply = { status: 200, body: { success: true, data: { ...subscription, payments: "none" } } };
    expect((await call({ action: "subscription", companyId })).status).toBe(503);
  });
});
