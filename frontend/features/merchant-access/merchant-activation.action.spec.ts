import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/merchant/activate/preview/route";
import {
  merchantActivationProgress,
  merchantActivationSteps,
} from "@/features/merchant-access/merchant-activation-contract";

let backend: Server, status: number, body: unknown, calls: { path: string; body: string }[];
const token = "a".repeat(64);
const previous = process.env.FLEETORA_API_URL;
// What the backend preview really returns: invitee and agreement data the page must never receive.
const preview = {
  success: true,
  data: {
    email: "owner@merchant.test",
    role: "OWNER",
    companyName: "Private company",
    merchantName: "Private merchant",
    activationStatus: "PENDING",
    requiresAgreement: true,
    agreement: { deliveryFeeMinor: "1500" },
  },
};
test.beforeAll(async () => {
  backend = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    calls.push({ path: new URL(req.url ?? "/", "http://fixture.invalid").pathname, body: raw });
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("No fixture port");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.beforeEach(() => {
  status = 200;
  body = preview;
  calls = [];
});
test.afterAll(async () => {
  if (previous === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = previous;
  backend.closeAllConnections();
  await new Promise<void>((resolve) => backend.close(() => resolve()));
});
function request(
  input: unknown = { token },
  { origin = "http://127.0.0.1:3000", path = "/api/merchant/activate/preview" } = {},
) {
  return new NextRequest(`http://127.0.0.1:3000${path}`, {
    method: "POST",
    headers: { origin, host: "127.0.0.1:3000", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

test("a usable invitation returns only its status, never invitee or agreement data", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const text = await response.text();
  expect(JSON.parse(text)).toEqual({ status: "valid" });
  for (const secret of ["owner@merchant.test", "Private", "OWNER", "1500", token])
    expect(text).not.toContain(secret);
  expect(calls).toEqual([{ path: "/merchant/invitations/preview", body: JSON.stringify({ token }) }]);
});

// OD-51: invalid, expired, used and revoked collapse into one generic answer.
for (const [code, message, expected, httpStatus] of [
  [400, "Invalid or expired invitation", "unusable", 400],
  [400, ["token must match /^[a-f0-9]{64}$/ regular expression"], "unusable", 400],
  [429, "Too many invitation attempts. Try again later.", "limited", 429],
  [404, "Cannot POST /merchant/invitations/preview", "unavailable", 503],
  [500, "private infrastructure diagnostic", "unavailable", 503],
] as const) {
  test(`backend ${code} (${JSON.stringify(message).slice(0, 40)}) maps to the generic ${expected} status`, async () => {
    status = code;
    body = { success: false, message };
    const response = await POST(request());
    expect(response.status).toBe(httpStatus);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ status: expected });
    expect(text).not.toContain("diagnostic");
    expect(calls).toHaveLength(1);
  });
}

test("a success body without preview data is not reported as usable", async () => {
  body = { success: true, data: null };
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
});

for (const [name, input] of [
  ["malformed token", { token: "bad" }],
  ["uppercase-only length mismatch", { token: "A".repeat(63) }],
  ["extra field", { token, merchantId: "x" }],
  ["non-object", [token]],
] as const) {
  test(`${name} is rejected without dispatching to the backend`, async () => {
    const response = await POST(request(input));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "unusable" });
    expect(calls).toHaveLength(0);
  });
}

test("cross-origin requests and query strings are rejected without dispatch", async () => {
  const foreign = await POST(request({ token }, { origin: "https://evil.example" }));
  expect(foreign.status).toBe(403);
  expect(await foreign.json()).toEqual({ status: "unavailable" });
  const query = await POST(request({ token }, { path: `/api/merchant/activate/preview?token=${token}` }));
  expect(query.status).toBe(400);
  expect(calls).toHaveLength(0);
});

test("the three activation steps are fixed and ordered", () => {
  expect(merchantActivationSteps).toEqual(["open-link", "open-app", "accept-in-app"]);
});

test("a usable link marks the link opened and the app as the current step", () => {
  expect(merchantActivationProgress("valid")).toEqual([
    { step: "open-link", state: "done" },
    { step: "open-app", state: "current" },
    { step: "accept-in-app", state: "upcoming" },
  ]);
});

test("no progress is claimed while checking or for links that cannot be used", () => {
  for (const check of ["checking", "unusable", "limited", "unavailable"] as const)
    expect(merchantActivationProgress(check)).toBeNull();
});
