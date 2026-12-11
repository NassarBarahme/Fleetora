"use client";
import { useEffect, useState } from "react";
import { withSessionLock } from "@/lib/auth/session-lock";
import type { SessionUser } from "@/lib/auth/session.types";
import { requestCountsAction } from "./search.action";

/** Roles that open the Requests page (see `workspace-access.ts`). */
const ROLES = ["COMPANY_ADMIN", "OPERATIONS", "ACCOUNTANT"];
export const REQUEST_COUNT_REFRESH_MS = 60_000;

/**
 * OD-220: requests waiting for company review, read when the shell mounts, every 60 seconds and
 * when the window regains focus. No push channel. A failed read keeps the last number rather
 * than showing a wrong one; null until the first read, and for roles without a Requests page.
 */
export function useRequestCount(user: SessionUser): number | null {
  const eligible = Boolean(user.orgId && user.company && ROLES.includes(user.role));
  const key = `${user.id}:${user.orgId}`;
  const [state, setState] = useState<{ key: string; total: number } | null>(null);
  useEffect(() => {
    if (!eligible || !user.orgId) return;
    let active = true;
    const scope = { userId: user.id, companyId: user.orgId };
    const read = () => {
      void withSessionLock(() => requestCountsAction(scope))
        .then((result) => {
          if (active && result.status === "ready") setState({ key, total: result.counts.total });
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, REQUEST_COUNT_REFRESH_MS);
    window.addEventListener("focus", read);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [eligible, key, user.id, user.orgId]);
  // Never show another user's or company's number.
  return eligible && state?.key === key ? state.total : null;
}
