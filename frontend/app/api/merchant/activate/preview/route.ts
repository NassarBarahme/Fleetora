import { NextRequest, NextResponse } from "next/server";
import {
  getBackendEndpoint,
  readBackendBody,
  requestBackend,
} from "@/lib/api/backend.server";
import { clientSourceFor } from "@/lib/api/client-source.server";
import { hasSameOrigin } from "@/lib/auth/same-origin.server";
import { object } from "@/features/operations/operations-contract";
import type { MerchantActivationCheck } from "@/features/merchant-access/merchant-activation-contract";

/**
 * OD-51: checks an invitation through the existing throttled backend preview and answers
 * with a generic status only. Invitee, company, merchant and agreement data stay on the
 * server; invalid, expired, used and revoked links share one answer. A Route Handler keeps
 * the token out of URLs and Server Action argument logs.
 */
export async function POST(request: NextRequest) {
  const reply = (status: MerchantActivationCheck, code: number) =>
    NextResponse.json(
      { status },
      { status: code, headers: { "Cache-Control": "no-store" } },
    );
  if (!hasSameOrigin(request)) return reply("unavailable", 403);
  if (
    request.nextUrl.search ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return reply("unusable", 400);
  try {
    const text = await request.text();
    if (text.length > 512) return reply("unusable", 400);
    const input: unknown = JSON.parse(text);
    if (
      !object(input) ||
      Object.keys(input).some((key) => key !== "token") ||
      typeof input.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(input.token)
    )
      return reply("unusable", 400);
    const endpoint = getBackendEndpoint("merchant/invitations/preview");
    if (!endpoint) return reply("unavailable", 503);
    const response = await requestBackend(endpoint, {
      method: "POST",
      body: { token: input.token },
      clientSource: await clientSourceFor("POST", endpoint),
    });
    if (response.status === 429) return reply("limited", 429);
    if (response.status === 400) return reply("unusable", 400);
    if (!response.ok) return reply("unavailable", 503);
    const body = await readBackendBody(response);
    if (!object(body) || body.success !== true || !object(body.data))
      return reply("unavailable", 503);
    return reply("valid", 200);
  } catch {
    return reply("unavailable", 503);
  }
}
