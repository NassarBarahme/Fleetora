"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { withSessionLock } from "@/lib/auth/session-lock";
import type { SessionUser } from "@/lib/auth/session.types";
import { onboardingAction } from "./onboarding.action";
import type { OnboardingResult } from "./onboarding-contract";

/** OD-47: only a Company Admin ever requests the checklist. */
export function useOnboarding(user: SessionUser) {
  const userId = user.id;
  const companyId = user.orgId;
  const allowed = user.role === "COMPANY_ADMIN" && Boolean(companyId) && user.company?.id === companyId;
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; result: OnboardingResult } | null>(null);
  const [dismissFailed, setDismissFailed] = useState(false);
  const [dismissing, startDismiss] = useTransition();
  const key = JSON.stringify([userId, companyId, allowed, attempt]);

  useEffect(() => {
    if (!allowed || !companyId) return;
    let active = true;
    void withSessionLock(() => onboardingAction({ userId, companyId }, "status"))
      .then((result) => {
        if (active) setResponse({ key, result });
      })
      .catch((error) => {
        unstable_rethrow(error);
        if (active) setResponse({ key, result: { status: "unavailable" } });
      });
    return () => {
      active = false;
    };
  }, [allowed, companyId, userId, key]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const dismiss = useCallback(() => {
    if (!companyId) return;
    setDismissFailed(false);
    startDismiss(async () => {
      try {
        const result = await withSessionLock(() => onboardingAction({ userId, companyId }, "dismiss"));
        if (result.status === "ready") setResponse({ key, result });
        else setDismissFailed(true);
      } catch (error) {
        unstable_rethrow(error);
        setDismissFailed(true);
      }
    });
  }, [companyId, key, userId]);

  // A newly signed-in identity never sees the previous one's checklist.
  const result = allowed && response?.key === key ? response.result : null;
  return { allowed, result, retry, dismiss, dismissing, dismissFailed };
}
