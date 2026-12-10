import { createServer, type Server } from "node:http";
import { NextRequest } from "next/server";
import { expect, test } from "@playwright/test";
import { handleLogoRead, handleLogoRemove, handleLogoWrite } from "./company-logo.route";
import { GET, PUT, DELETE } from "@/app/api/company/logo/route";

const userId = "10000000-0000-4000-8000-000000000001",
  companyId = "10000000-0000-4000-8000-000000000002",
  otherCompany = "10000000-0000-4000-8000-000000000003";
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x20, 0, 0, 0]), Buffer.from("WEBPVP8 fixture-bytes-of-the-logo")]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fixture png body")]);

type Seen = { method: string; path: string; context: string | undefined; authorization: string | undefined; ifNoneMatch: string | undefined; contentType: string | undefined; parts?: { name: string; filename: string | null; type: string; bytes: Buffer }[]; json?: unknown };
type Reply = { status: number; type?: string; body?: Buffer | string; etag?: string };
let server: Server, oldApi: string | undefined, role: string, seen: Seen[], read: Reply, write: Reply;

test.beforeAll(async () => {
  oldApi = process.env.FLEETORA_API_URL;
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks);
    const header = (name: string) => (typeof req.headers[name] === "string" ? req.headers[name] : undefined);
    if (req.url === "/auth/session") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ success: true, data: { id: userId, name: "Admin", email: null, role, orgId: role === "PLATFORM_ADMIN" ? null : companyId, company: role === "PLATFORM_ADMIN" ? null : { id: companyId, name: "Company", currency: "ILS", approvalStatus: "ACTIVE", logoVersion: 2 } } }));
    }
    const entry: Seen = { method: req.method ?? "", path: req.url ?? "", context: header("x-fleetora-company-context"), authorization: header("authorization"), ifNoneMatch: header("if-none-match"), contentType: header("content-type") };
    if (req.method === "PUT") {
      const form = await new Response(raw, { headers: { "content-type": header("content-type") ?? "" } }).formData();
      entry.parts = await Promise.all([...form.entries()].map(async ([name, value]) => typeof value === "string"
        ? { name, filename: null, type: "", bytes: Buffer.from(value) }
        : { name, filename: value.name, type: value.type, bytes: Buffer.from(await value.arrayBuffer()) }));
    } else if (req.method === "DELETE" && raw.length) entry.json = JSON.parse(raw.toString());
    seen.push(entry);
    const reply = req.method === "GET" ? read : write;
    if (req.method === "GET" && reply.etag && req.headers["if-none-match"] === reply.etag) { res.statusCode = 304; res.setHeader("ETag", reply.etag); return res.end(); }
    res.statusCode = reply.status;
    res.setHeader("Content-Type", reply.type ?? "application/json");
    if (reply.etag) res.setHeader("ETag", reply.etag);
    res.end(reply.body ?? JSON.stringify({ success: true, data: { version: req.method === "DELETE" ? null : 3 } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing owned port");
  process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (oldApi === undefined) delete process.env.FLEETORA_API_URL;
  else process.env.FLEETORA_API_URL = oldApi;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(() => {
  role = "COMPANY_ADMIN";
  seen = [];
  read = { status: 200, type: "image/webp", body: webp, etag: '"abc123"' };
  write = { status: 200 };
});

const base = "http://localhost:3100/api/company/logo";
const headers = (extra: Record<string, string> = {}) => ({ Host: "localhost:3100", Cookie: "fleetora_access=fixture", ...extra });
const get = (query = `?c=${companyId}&v=2`, extra: Record<string, string> = {}) =>
  new NextRequest(`${base}${query}`, { method: "GET", headers: headers({ "Sec-Fetch-Site": "same-origin", ...extra }) });
function upload(fields: Record<string, string | Blob | undefined> = {}, extra: Record<string, string> = {}, parts: [string, Blob | string][] = []) {
  const form = new FormData();
  form.set("userId", userId);
  form.set("companyId", companyId);
  form.set("logo", new File([png], "../../my logo.PNG", { type: "image/png" }));
  for (const [name, value] of Object.entries(fields)) if (value === undefined) form.delete(name); else form.set(name, value);
  for (const [name, value] of parts) form.append(name, value);
  return new NextRequest(base, { method: "PUT", headers: headers({ Origin: "http://localhost:3100", ...extra }), body: form });
}
const remove = (body: unknown = { userId, companyId }, extra: Record<string, string> = {}) =>
  new NextRequest(base, { method: "DELETE", headers: headers({ Origin: "http://localhost:3100", "Content-Type": "application/json", ...extra }), body: JSON.stringify(body) });
const logoCalls = () => seen.filter((entry) => entry.path === "/company/logo");

test("OD-215 the logo is passed to the browser with the same safe headers and nothing the backend did not send", async () => {
  const response = await handleLogoRead(get());
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/webp");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cache-control")).toBe("private, no-cache");
  expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  expect(response.headers.get("etag")).toBe('"abc123"');
  expect(Buffer.from(await response.arrayBuffer()).equals(webp)).toBe(true);
  expect(logoCalls()).toEqual([expect.objectContaining({ method: "GET", path: "/company/logo", context: companyId, authorization: "Bearer fixture" })]);
  expect((await GET(get())).status).toBe(200);
});

test("a matching If-None-Match answers 304 without a body", async () => {
  const response = await handleLogoRead(get(undefined, { "If-None-Match": '"abc123"' }));
  expect(response.status).toBe(304);
  expect(response.headers.get("etag")).toBe('"abc123"');
  expect(await response.text()).toBe("");
  expect(logoCalls()[0].ifNoneMatch).toBe('"abc123"');
  expect((await handleLogoRead(get(undefined, { "If-None-Match": "not an etag <script>" }))).status).toBe(400);
});

test("a company without a logo is a plain 404 the page answers with initials", async () => {
  read = { status: 404, body: JSON.stringify({ success: false, message: "The company has no logo" }) };
  const response = await handleLogoRead(get());
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).not.toBe("image/webp");
});

test("OD-215 reading is refused before the backend is asked: cross-site, other query, other company, wrong role", async () => {
  expect((await handleLogoRead(get(undefined, { "Sec-Fetch-Site": "cross-site" }))).status).toBe(403);
  expect((await handleLogoRead(get(undefined, { Origin: "https://evil.example" }))).status).toBe(403);
  expect((await handleLogoRead(get(`?c=${companyId}&v=2&x=1`))).status).toBe(400);
  expect((await handleLogoRead(get("?v=abc"))).status).toBe(400);
  expect((await handleLogoRead(get(`?c=${otherCompany}&v=2`))).status).toBe(404);
  for (const forbidden of ["PLATFORM_ADMIN", "MERCHANT"]) {
    role = forbidden;
    expect((await handleLogoRead(get())).status, forbidden).toBe(403);
  }
  expect(logoCalls()).toEqual([]);
  expect((await handleLogoRead(new NextRequest(`${base}?v=2`, { method: "GET", headers: { Host: "localhost:3100" } }))).status).toBe(401);
});

test("only a WebP image of a sane size is ever passed on", async () => {
  read = { status: 200, type: "text/html", body: "<script>alert(1)</script>", etag: '"abc123"' };
  expect((await handleLogoRead(get())).status).toBe(503);
  read = { status: 200, type: "image/svg+xml", body: "<svg/>", etag: '"abc123"' };
  expect((await handleLogoRead(get())).status).toBe(503);
  read = { status: 200, type: "image/webp", body: Buffer.alloc(1_048_577), etag: '"abc123"' };
  expect((await handleLogoRead(get())).status).toBe(503);
  read = { status: 200, type: "image/webp", body: webp, etag: 'x"><script>' };
  expect((await handleLogoRead(get())).status).toBe(503);
});

test("OD-215 the upload sends the backend exactly one anonymous file and the company the session resolved", async () => {
  const response = await handleLogoWrite(upload());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ status: "ready", data: { version: 3 } });
  const [call] = logoCalls();
  expect(call).toMatchObject({ method: "PUT", context: companyId, authorization: "Bearer fixture" });
  expect(call.contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(call.parts).toHaveLength(1);
  expect(call.parts![0]).toMatchObject({ name: "logo", filename: "logo", type: "image/png" });
  expect(call.parts![0].bytes.equals(png)).toBe(true);
  expect((await PUT(upload())).status).toBe(200);
});

test("an upload that is not exactly userId, companyId and one logo file never reaches the backend", async () => {
  const cases: [string, NextRequest, number][] = [
    ["cross-origin", upload({}, { Origin: "https://evil.example" }), 403],
    ["no origin", new NextRequest(base, { method: "PUT", headers: headers(), body: new FormData() }), 403],
    ["extra field", upload({ role: "COMPANY_ADMIN" }), 400],
    ["second file", upload({}, {}, [["logo", new File([png], "b.png", { type: "image/png" })]]), 400],
    ["other file name", upload({ logo: undefined }, {}, [["file", new File([png], "a.png", { type: "image/png" })]]), 400],
    ["no file", upload({ logo: undefined }), 400],
    ["text instead of a file", upload({ logo: "just text" }), 400],
    ["no user", upload({ userId: undefined }), 400],
    ["other user", upload({ userId: otherCompany }), 409],
    ["other company", upload({ companyId: otherCompany }), 409],
    ["declared too large", upload({}, { "Content-Length": "5000000" }), 413],
  ];
  for (const [label, request, status] of cases) expect((await handleLogoWrite(request)).status, label).toBe(status);
  expect(logoCalls()).toEqual([]);
  for (const forbidden of ["ACCOUNTANT", "OPERATIONS", "MERCHANT", "PLATFORM_ADMIN"]) {
    role = forbidden;
    expect((await handleLogoWrite(upload())).status, forbidden).toBe(403);
  }
  expect(logoCalls()).toEqual([]);
});

test("an upload larger than the limit is stopped while it is read, even without a declared length", async () => {
  const response = await handleLogoWrite(upload({ logo: new File([Buffer.alloc(1_200_000, 1)], "big.png", { type: "image/png" }) }));
  expect(response.status).toBe(413);
  expect(await response.json()).toEqual({ status: "too-large", code: "LOGO_TOO_LARGE" });
  expect(logoCalls()).toEqual([]);
});

test("the backend's refusal is shown as a precise, safe answer", async () => {
  const cases: [Reply, number, unknown][] = [
    [{ status: 415, body: JSON.stringify({ success: false, code: "LOGO_SVG", message: "SVG logos are not accepted" }) }, 415, { status: "invalid", code: "LOGO_SVG" }],
    [{ status: 400, body: JSON.stringify({ success: false, code: "LOGO_DIMENSIONS" }) }, 400, { status: "invalid", code: "LOGO_DIMENSIONS" }],
    [{ status: 400, body: JSON.stringify({ success: false, code: "<script>" }) }, 400, { status: "invalid" }],
    [{ status: 413, body: JSON.stringify({ success: false, message: "File too large" }) }, 413, { status: "too-large", code: "LOGO_TOO_LARGE" }],
    [{ status: 429, body: JSON.stringify({ success: false, retryAfterSeconds: 120 }) }, 429, { status: "limited", retryAfterSeconds: 120 }],
    [{ status: 429, body: JSON.stringify({ success: false, retryAfterSeconds: -5 }) }, 429, { status: "limited" }],
    [{ status: 409, body: JSON.stringify({ success: false, code: "SUBSCRIPTION_READ_ONLY", details: { endedOn: "2026-10-01", readOnlySince: "2026-10-09" } }) }, 409, { status: "conflict", refusal: { code: "SUBSCRIPTION_READ_ONLY", readOnly: { endedOn: "2026-10-01", readOnlySince: "2026-10-09" } } }],
    [{ status: 403, body: "{}" }, 403, { status: "forbidden" }],
    [{ status: 500, body: "{}" }, 503, { status: "unavailable" }],
    [{ status: 200, body: JSON.stringify({ success: true, data: { version: "3" } }) }, 503, { status: "unavailable" }],
    [{ status: 200, body: "<html>" }, 503, { status: "unavailable" }],
  ];
  for (const [reply, status, body] of cases) {
    write = reply;
    const response = await handleLogoWrite(upload());
    expect(response.status, JSON.stringify(body)).toBe(status);
    expect(await response.json()).toEqual(body);
  }
});

test("removing the logo sends one DELETE for the session company and nothing else", async () => {
  const response = await handleLogoRemove(remove());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ready", data: { version: null } });
  expect(logoCalls()).toEqual([expect.objectContaining({ method: "DELETE", context: companyId, authorization: "Bearer fixture" })]);
  expect((await DELETE(remove())).status).toBe(200);
  seen = [];
  const refused: [string, NextRequest, number][] = [
    ["cross-origin", remove(undefined, { Origin: "https://evil.example" }), 403],
    ["extra field", remove({ userId, companyId, version: 1 }), 400],
    ["other company", remove({ userId, companyId: otherCompany }), 409],
    ["not json", new NextRequest(base, { method: "DELETE", headers: headers({ Origin: "http://localhost:3100" }), body: "x" }), 503],
  ];
  for (const [label, request, status] of refused) expect((await handleLogoRemove(request)).status, label).toBe(status);
  role = "ACCOUNTANT";
  expect((await handleLogoRemove(remove())).status).toBe(403);
  expect(logoCalls()).toEqual([]);
});
