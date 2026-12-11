import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/auth/same-origin.server";
import { resolveSession } from "@/lib/auth/session.server";
import {
  accessCookie,
  refreshCookie,
  setSessionTokens,
  clearSessionCookies,
} from "@/lib/auth/cookies.server";
import {
  getBackendEndpoint,
  requestBackend,
  readBackendBody,
} from "@/lib/api/backend.server";
import { companyRefusalFrom, type CompanyRefusal } from "@/lib/api/company-refusal";
import { record } from "@/features/platform/platform-contract";
import { isCompany, isCompanyUsage } from "./company-contract";
export async function handleCompany(request: NextRequest) {
  const envelope = new NextResponse(null, {
      headers: { "Cache-Control": "private, no-store" },
    }),
    reply = (status: string, code: number, data?: unknown, refusal?: CompanyRefusal) =>
      NextResponse.json(
        { status, ...(data === undefined ? {} : { data }), ...(refusal ? { refusal } : {}) },
        { status: code, headers: envelope.headers },
      );
  if (!hasSameOrigin(request)) return reply("forbidden", 403);
  if (request.nextUrl.search) return reply("invalid", 400);
  try {
    const text = await request.text();
    if (text.length > 4096) return reply("invalid", 400);
    const input: unknown = JSON.parse(text);
    if (
      !record(input) ||
      !["status", "profile", "usage", "save", "resubmit", "custody"].includes(
        String(input.action),
      ) ||
      typeof input.userId !== "string" ||
      typeof input.companyId !== "string"
    )
      return reply("invalid", 400);
    // OD-234: the custody switch is its own write with only the revision and the boolean.
    const custody = input.action === "custody";
    const write = input.action === "save" || input.action === "resubmit",
      fields = [
        "action",
        "userId",
        "companyId",
        ...(write ? ["name", "phone", "address", "revision"] : []),
        ...(custody ? ["revision", "requireCustodyBeforeStart"] : []),
        // OD-212: the status page resubmission takes only the original three fields.
        ...(input.action === "save" ? ["email", "website", "taxNumber"] : []),
      ];
    if (
      Object.keys(input).some((key) => !fields.includes(key)) ||
      (write &&
        (typeof input.name !== "string" ||
          input.name.trim().length < 2 ||
          input.name.length > 160 ||
          !Number.isInteger(input.revision) ||
          (typeof input.phone !== "string" && input.phone !== undefined) ||
          (typeof input.address !== "string" && input.address !== undefined) ||
          ![[input.email, 254], [input.website, 2048], [input.taxNumber, 40]].every(([text, max]) => text === undefined || (typeof text === "string" && text.length <= Number(max))))) ||
      (custody && (!Number.isInteger(input.revision) || typeof input.requireCustodyBeforeStart !== "boolean"))
    )
      return reply("invalid", 400);
    const jar = {
      get: (name: string) => request.cookies.get(name),
      set: envelope.cookies.set.bind(envelope.cookies),
      delete: envelope.cookies.delete.bind(envelope.cookies),
    };
    const session = await resolveSession({
      access: jar.get(accessCookie)?.value,
      refresh: jar.get(refreshCookie)?.value,
    });
    if (session.status === "unauthenticated") {
      clearSessionCookies(jar);
      return reply("unauthenticated", 401);
    }
    if (session.status === "refresh-rejected") return reply("changed", 409);
    if (session.tokens) setSessionTokens(jar, session.tokens);
    if (session.status !== "ready") return reply("unavailable", 503);
    if (
      session.user.id !== input.userId ||
      session.user.orgId !== input.companyId ||
      session.user.company?.id !== input.companyId
    )
      return reply("changed", 409);
    if (
      session.user.role === "PLATFORM_ADMIN" ||
      (input.action !== "status" && session.user.role !== "COMPANY_ADMIN")
    )
      return reply("forbidden", 403);
    const endpoint = getBackendEndpoint(
      input.action === "status"
        ? "company/status"
        : input.action === "usage"
          ? "company/usage"
          : input.action === "resubmit"
            ? "company/status/resubmit"
            : custody
              ? "company/settings/custody"
              : "company/profile",
    );
    if (!endpoint) return reply("unavailable", 503);
    const response = await requestBackend(endpoint, {
      method: custody ? "PATCH" : write ? (input.action === "save" ? "PATCH" : "POST") : "GET",
      ...(custody
        ? { body: { revision: input.revision, requireCustodyBeforeStart: input.requireCustodyBeforeStart } }
        : write
        ? {
            body: {
              name: input.name,
              phone: input.phone,
              address: input.address,
              email: input.email,
              website: input.website,
              taxNumber: input.taxNumber,
              revision: input.revision,
            },
          }
        : {}),
      bearer: session.tokens?.accessToken ?? jar.get(accessCookie)?.value,
      expectedCompany: input.companyId,
    });
    const body = await readBackendBody(response);
    if (response.status === 401) {
      clearSessionCookies(jar);
      return reply("unauthenticated", 401);
    }
    if (!response.ok) {
      // OD-90/OD-98: the shared refusal is read before the feature's own 409 mapping.
      const refusal = response.status === 409 ? companyRefusalFrom(body) : null;
      if (response.status === 409) return reply("conflict", 409, undefined, refusal ?? undefined);
      return reply(
        response.status === 403
          ? "forbidden"
          : response.status === 400
            ? "invalid"
            : "unavailable",
        [400, 403].includes(response.status) ? response.status : 503,
      );
    }
    // OD-213: aggregate usage of the actor's own company only.
    if (input.action === "usage")
      return record(body) && body.success === true && isCompanyUsage(body.data) && body.data.companyId === session.user.orgId
        ? reply("ready", 200, body.data)
        : reply("unavailable", 503);
    return record(body) &&
      body.success === true &&
      record(body.data) &&
      isCompany(body.data.company) &&
      body.data.company.id === session.user.orgId
      ? reply("ready", 200, body.data)
      : reply("unavailable", 503);
  } catch {
    return reply("unavailable", 503);
  }
}
