import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/auth/same-origin.server";
import { resolveSession } from "@/lib/auth/session.server";
import { accessCookie, refreshCookie, setSessionTokens, clearSessionCookies } from "@/lib/auth/cookies.server";
import { getBackendEndpoint, requestBackend, readBackendBody } from "@/lib/api/backend.server";
import { companyRefusalFrom } from "@/lib/api/company-refusal";
import { staffRoles } from "@/features/staff/staff.types";
import type { SessionUser } from "@/lib/auth/session.types";

/** OD-214/OD-215: the same-origin proxy for the own company's logo (read, upload, remove). */
const LOGO_LIMIT = 1_048_576;
/** The file plus its two small fields and the multipart framing. */
const FORM_LIMIT = LOGO_LIMIT + 16_384;
const WRITE_CODES = ["LOGO_EMPTY", "LOGO_TOO_LARGE", "LOGO_SVG", "LOGO_TYPE", "LOGO_INVALID", "LOGO_DIMENSIONS"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const ETAG = /^"[A-Za-z0-9_-]{1,64}"$/;
const JSON_HEADERS = { "Cache-Control": "private, no-store" };

type Opened = { user: SessionUser; bearer: string | undefined };

/** A JSON object read without trusting it; null for anything else. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}

const cookieJar = (request: NextRequest, envelope: NextResponse) => ({
  get: (name: string) => request.cookies.get(name),
  set: envelope.cookies.set.bind(envelope.cookies),
  delete: envelope.cookies.delete.bind(envelope.cookies),
});

/** The signed-in user, with the cookie changes a token refresh needs, or the status to answer with. */
async function openSession(request: NextRequest, envelope: NextResponse): Promise<Opened | "unauthenticated" | "changed" | "unavailable"> {
  const jar = cookieJar(request, envelope);
  const session = await resolveSession({ access: jar.get(accessCookie)?.value, refresh: jar.get(refreshCookie)?.value });
  if (session.status === "unauthenticated") {
    clearSessionCookies(jar);
    return "unauthenticated";
  }
  if (session.status === "refresh-rejected") return "changed";
  if (session.tokens) setSessionTokens(jar, session.tokens);
  if (session.status !== "ready") return "unavailable";
  return { user: session.user, bearer: session.tokens?.accessToken ?? jar.get(accessCookie)?.value };
}

const failure = { unauthenticated: 401, changed: 409, unavailable: 503 } as const;

function jsonReplier(envelope: NextResponse) {
  return (status: string, code: number, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ status, ...extra }, { status: code, headers: envelope.headers });
}

/** An image-endpoint answer without a body, carrying any cookie changes of this request. */
function bare(envelope: NextResponse, status: number): NextResponse {
  const response = new NextResponse(null, { status, headers: JSON_HEADERS });
  for (const cookie of envelope.cookies.getAll()) response.cookies.set(cookie);
  return response;
}

/** Reads the body but never more than `limit` bytes; null means it was larger. */
async function readCapped(request: NextRequest, limit: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      // Stop reading without cancelling: cancelling makes the platform stream fail later, off this request.
      reader.releaseLock();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

const isWebp = (bytes: Uint8Array) => bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP";

/** GET: the signed-in company staff member's own company logo, safe to show in an img element. */
export async function handleLogoRead(request: NextRequest): Promise<NextResponse> {
  const envelope = new NextResponse(null, { headers: JSON_HEADERS });
  try {
    // A cross-site page must not be able to make this request on the user's behalf.
    const site = request.headers.get("sec-fetch-site");
    if ((request.headers.get("origin") && !hasSameOrigin(request)) || (site && !["same-origin", "none"].includes(site))) return bare(envelope, 403);
    const params = [...request.nextUrl.searchParams.entries()];
    const companyParam = request.nextUrl.searchParams.get("c"), versionParam = request.nextUrl.searchParams.get("v");
    if (
      params.length > 2 || params.some(([key]) => key !== "c" && key !== "v") ||
      (versionParam !== null && !/^\d{1,9}$/.test(versionParam)) ||
      (companyParam !== null && !/^[0-9a-f-]{36}$/i.test(companyParam))
    ) return bare(envelope, 400);
    const conditional = request.headers.get("if-none-match");
    if (conditional !== null && !ETAG.test(conditional)) return bare(envelope, 400);

    const opened = await openSession(request, envelope);
    if (typeof opened === "string") return bare(envelope, failure[opened]);
    const { user } = opened;
    if (!user.orgId || user.company?.id !== user.orgId || !staffRoles.some((role) => role === user.role)) return bare(envelope, 403);
    if (companyParam !== null && companyParam !== user.orgId) return bare(envelope, 404);

    const endpoint = getBackendEndpoint("company/logo");
    if (!endpoint) return bare(envelope, 503);
    const response = await requestBackend(endpoint, {
      method: "GET",
      bearer: opened.bearer,
      expectedCompany: user.orgId,
      ...(conditional ? { headers: { "If-None-Match": conditional } } : {}),
    });
    if (response.status === 401) {
      clearSessionCookies(cookieJar(request, envelope));
      return bare(envelope, 401);
    }
    if (response.status === 404 || response.status === 403) return bare(envelope, response.status);
    const etag = response.headers.get("etag");
    if (!etag || !ETAG.test(etag)) return bare(envelope, 503);
    const imageHeaders = {
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      Vary: "Cookie",
      ETag: etag,
    };
    const finish = (image: NextResponse) => {
      for (const cookie of envelope.cookies.getAll()) image.cookies.set(cookie);
      return image;
    };
    if (response.status === 304) return finish(new NextResponse(null, { status: 304, headers: imageHeaders }));
    // Only a modest WebP is passed on: never whatever the upstream happened to send.
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (response.status !== 200 || response.headers.get("content-type") !== "image/webp" || declared > LOGO_LIMIT) return bare(envelope, 503);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > LOGO_LIMIT || !isWebp(bytes)) return bare(envelope, 503);
    return finish(new NextResponse(bytes, { status: 200, headers: imageHeaders }));
  } catch {
    return bare(envelope, 503);
  }
}

type BackendReply = { response: Response; body: unknown };

/** Shapes a refused or failed backend write exactly like the other company-app writes. */
function writeFailure(reply: ReturnType<typeof jsonReplier>, { response, body }: BackendReply, clear: () => void): NextResponse {
  const envelope = asRecord(body);
  const code = typeof envelope?.code === "string" && WRITE_CODES.includes(envelope.code) ? envelope.code : undefined;
  switch (response.status) {
    case 401:
      clear();
      return reply("unauthenticated", 401);
    case 400:
    case 415:
      return reply("invalid", response.status, code ? { code } : {});
    case 413:
      return reply("too-large", 413, { code: "LOGO_TOO_LARGE" });
    case 429: {
      const wait = envelope?.retryAfterSeconds;
      return reply("limited", 429, typeof wait === "number" && Number.isInteger(wait) && wait > 0 && wait <= 86_400 ? { retryAfterSeconds: wait } : {});
    }
    case 409: {
      const refusal = companyRefusalFrom(body);
      return reply("conflict", 409, refusal ? { refusal } : {});
    }
    case 403:
      return reply("forbidden", 403);
    default:
      return reply("unavailable", 503);
  }
}

/** PUT: one image for the signed-in company administrator's own company. */
export async function handleLogoWrite(request: NextRequest): Promise<NextResponse> {
  const envelope = new NextResponse(null, { headers: JSON_HEADERS });
  const reply = jsonReplier(envelope);
  try {
    if (!hasSameOrigin(request)) return reply("forbidden", 403);
    if (request.nextUrl.search) return reply("invalid", 400);
    const tooLarge = () => reply("too-large", 413, { code: "LOGO_TOO_LARGE" });
    if (Number(request.headers.get("content-length") ?? 0) > FORM_LIMIT) return tooLarge();
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("multipart/form-data")) return reply("invalid", 400);
    const bytes = await readCapped(request, FORM_LIMIT);
    if (!bytes) return tooLarge();
    let form: FormData;
    try {
      form = await new Response(bytes as BodyInit, { headers: { "content-type": contentType } }).formData();
    } catch {
      return reply("invalid", 400);
    }
    const entries = [...form.entries()];
    const file = form.get("logo"), userId = form.get("userId"), companyId = form.get("companyId");
    if (
      entries.length !== 3 || new Set(entries.map(([name]) => name)).size !== 3 ||
      !(file instanceof File) || typeof userId !== "string" || typeof companyId !== "string"
    ) return reply("invalid", 400);
    if (file.size > LOGO_LIMIT) return tooLarge();

    const opened = await openSession(request, envelope);
    if (typeof opened === "string") return reply(opened, failure[opened]);
    const { user } = opened;
    if (user.role === "PLATFORM_ADMIN") return reply("forbidden", 403);
    if (user.id !== userId || user.orgId !== companyId || user.company?.id !== companyId) return reply("changed", 409);
    if (user.role !== "COMPANY_ADMIN") return reply("forbidden", 403);

    const endpoint = getBackendEndpoint("company/logo");
    if (!endpoint) return reply("unavailable", 503);
    // Only the image goes on: no client file name and no client-claimed type beyond the three allowed.
    const out = new FormData();
    out.set("logo", new File([await file.arrayBuffer()], "logo", { type: IMAGE_TYPES.includes(file.type) ? file.type : "application/octet-stream" }));
    const response = await requestBackend(endpoint, { method: "PUT", form: out, bearer: opened.bearer, expectedCompany: companyId });
    const body = await readBackendBody(response);
    if (!response.ok)
      return writeFailure(reply, { response, body }, () => clearSessionCookies(cookieJar(request, envelope)));
    const answer = asRecord(body), data = asRecord(answer?.data);
    return answer?.success === true && data && typeof data.version === "number" && Number.isInteger(data.version) && data.version > 0
      ? reply("ready", 200, { data: { version: data.version } })
      : reply("unavailable", 503);
  } catch {
    return reply("unavailable", 503);
  }
}

/** DELETE: removes the signed-in company administrator's own company logo. */
export async function handleLogoRemove(request: NextRequest): Promise<NextResponse> {
  const envelope = new NextResponse(null, { headers: JSON_HEADERS });
  const reply = jsonReplier(envelope);
  try {
    if (!hasSameOrigin(request)) return reply("forbidden", 403);
    if (request.nextUrl.search) return reply("invalid", 400);
    const text = await request.text();
    if (text.length > 512) return reply("invalid", 400);
    const input: unknown = JSON.parse(text);
    const fields = asRecord(input);
    if (!fields || Object.keys(fields).length !== 2 || typeof fields.userId !== "string" || typeof fields.companyId !== "string") return reply("invalid", 400);

    const opened = await openSession(request, envelope);
    if (typeof opened === "string") return reply(opened, failure[opened]);
    const { user } = opened;
    if (user.role === "PLATFORM_ADMIN") return reply("forbidden", 403);
    if (user.id !== fields.userId || user.orgId !== fields.companyId || user.company?.id !== fields.companyId) return reply("changed", 409);
    if (user.role !== "COMPANY_ADMIN") return reply("forbidden", 403);

    const endpoint = getBackendEndpoint("company/logo");
    if (!endpoint) return reply("unavailable", 503);
    const response = await requestBackend(endpoint, { method: "DELETE", bearer: opened.bearer, expectedCompany: fields.companyId });
    const body = await readBackendBody(response);
    if (!response.ok)
      return writeFailure(reply, { response, body }, () => clearSessionCookies(cookieJar(request, envelope)));
    const answer = asRecord(body), data = asRecord(answer?.data);
    return answer?.success === true && data && data.version === null ? reply("ready", 200, { data: { version: null } }) : reply("unavailable", 503);
  } catch {
    return reply("unavailable", 503);
  }
}
