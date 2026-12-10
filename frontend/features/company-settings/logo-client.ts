"use client";
import { withSessionLock } from "@/lib/auth/session-lock";
import { notifySessionChange } from "@/features/auth/session/session-events";
import { record } from "@/features/platform/platform-contract";
import { publishCompanyLogo } from "@/features/companies/company-logo-store";
import type { SessionUser } from "@/lib/auth/session.types";
import type { LogoProblem } from "./logo-file";

export type LogoResult = { ok: true; version: number | null } | { ok: false; problem: LogoProblem };

const FILE_CODES: Record<string, LogoProblem> = { LOGO_SVG: "svg", LOGO_DIMENSIONS: "dimensions", LOGO_TYPE: "type", LOGO_EMPTY: "empty", LOGO_TOO_LARGE: "tooLarge" };

/** What the same-origin logo route answered, as the one problem the user is told about. */
export function logoProblemOf(answer: Record<string, unknown>, fallback: LogoProblem): LogoProblem {
  switch (answer.status) {
    case "too-large": return "tooLarge";
    case "limited": return "limited";
    case "forbidden": return "forbidden";
    case "conflict": return record(answer.refusal) && answer.refusal.code === "SUBSCRIPTION_READ_ONLY" ? "readOnly" : fallback;
    case "invalid": return typeof answer.code === "string" ? (FILE_CODES[answer.code] ?? "invalid") : "invalid";
    default: return fallback;
  }
}

async function send(init: RequestInit, user: SessionUser, fallback: LogoProblem, expected: "number" | "null"): Promise<LogoResult> {
  const companyId = user.orgId;
  if (!companyId || user.company?.id !== companyId) return { ok: false, problem: "failed" };
  return withSessionLock(async () => {
    try {
      const response = await fetch("/api/company/logo", { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
      const answer: unknown = await response.json();
      if (response.status === 401) notifySessionChange();
      if (!record(answer)) return { ok: false, problem: fallback } as const;
      const data = answer.data;
      const version = record(data) ? data.version : undefined;
      if (answer.status === "ready" && (expected === "null" ? version === null : typeof version === "number")) {
        // The new logo shows everywhere at once; the session catches up at its next refresh.
        publishCompanyLogo({ companyId, base: user.company?.logoVersion ?? null, version: version as number | null });
        return { ok: true, version: version as number | null } as const;
      }
      return { ok: false, problem: logoProblemOf(answer, fallback) } as const;
    } catch {
      return { ok: false, problem: fallback } as const;
    }
  });
}

/** PUT the cropped square for the signed-in company; the server decides what is stored. */
export function uploadCompanyLogo(user: SessionUser, image: Blob): Promise<LogoResult> {
  const form = new FormData();
  form.set("userId", user.id);
  form.set("companyId", user.orgId ?? "");
  form.set("logo", new File([image], "logo", { type: image.type }));
  return send({ method: "PUT", body: form }, user, "failed", "number");
}

export function removeCompanyLogo(user: SessionUser): Promise<LogoResult> {
  return send({ method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: user.id, companyId: user.orgId }) }, user, "removeFailed", "null");
}
