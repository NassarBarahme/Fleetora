"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { Stepper } from "@/components/ui/stepper";
import { PasswordRecoveryShell } from "@/features/auth/password-recovery/password-recovery-shell";
import { useLocale } from "@/lib/i18n";
import {
  isMerchantActivationCheck,
  merchantActivationProgress,
  type MerchantActivationCheck,
} from "./merchant-activation-contract";
import { merchantActivationCopy } from "./merchant-activation-copy";

type Copy = (typeof merchantActivationCopy)["en"];
// The app's activation intent accepts this path; without a token it opens normally.
const appHome = "fleetora-merchant://app/activate";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function fragmentToken() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const entries = [...params.entries()];
  const token = params.get("token");
  return entries.length === 1 && token && /^[a-f0-9]{64}$/i.test(token)
    ? token
    : "";
}

/** OD-51: asks the server whether the link is usable; the token travels only in the body. */
async function checkInvitation(token: string): Promise<MerchantActivationCheck> {
  try {
    const response = await fetch("/api/merchant/activate/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      cache: "no-store",
    });
    const body: unknown = await response.json();
    const status =
      body && typeof body === "object" && "status" in body ? body.status : null;
    return isMerchantActivationCheck(status) ? status : "unavailable";
  } catch {
    return "unavailable";
  }
}

function useInvitationCheck(token: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    token: string;
    attempt: number;
    check: MerchantActivationCheck;
  }>();
  useEffect(() => {
    if (!token) return;
    let current = true;
    void checkInvitation(token).then((check) => {
      if (current) setResult({ token, attempt, check });
    });
    return () => {
      current = false;
    };
  }, [token, attempt]);
  const check: MerchantActivationCheck | "checking" =
    token === null
      ? "checking"
      : !token
        ? "unusable"
        : result?.token === token && result.attempt === attempt
          ? result.check
          : "checking";
  return { check, retry: () => setAttempt((value) => value + 1) };
}

export function MerchantActivationPage() {
  const { locale } = useLocale();
  const copy = merchantActivationCopy[locale];
  const token = useSyncExternalStore<string | null>(
    subscribe,
    fragmentToken,
    () => null,
  );
  const { check, retry } = useInvitationCheck(token);

  return (
    <PasswordRecoveryShell>
      <section
        aria-labelledby="merchant-activation-title"
        className="w-full max-w-md space-y-5 rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8"
      >
        <h1 id="merchant-activation-title" className="text-2xl font-semibold">
          {copy.title}
        </h1>
        {check === "checking" ? (
          <LoadingState>{copy.checking}</LoadingState>
        ) : check === "unusable" ? (
          <UnusableInvitation copy={copy} />
        ) : check === "valid" && token ? (
          <UsableInvitation copy={copy} token={token} />
        ) : (
          <ErrorState
            title={check === "limited" ? copy.limitedTitle : copy.unavailableTitle}
            hint={check === "limited" ? copy.limited : copy.unavailable}
            action={
              <Button type="button" variant="outline" onClick={retry}>
                {copy.retry}
              </Button>
            }
          />
        )}
      </section>
    </PasswordRecoveryShell>
  );
}

function UnusableInvitation({ copy }: { copy: Copy }) {
  return (
    <div className="space-y-4">
      <div
        role="alert"
        className="space-y-1 rounded-md border border-danger-border bg-danger-background p-3 text-sm text-foreground"
      >
        <p className="font-medium">{copy.unusableTitle}</p>
        <p>{copy.unusable}</p>
      </div>
      {/* Opens the app on its start screen; it only launches on tap. */}
      <Button asChild variant="outline">
        <a href={appHome} rel="noreferrer">
          {copy.open}
        </a>
      </Button>
      <p className="text-sm leading-6 text-muted-foreground">
        {copy.unusableHint}
      </p>
    </div>
  );
}

function UsableInvitation({ copy, token }: { copy: Copy; token: string }) {
  const [feedback, setFeedback] = useState<"copied" | "failed">();
  const [showCode, setShowCode] = useState(false);
  const codeId = useId();
  const hintId = useId();
  const nextId = useId();
  const progress = merchantActivationProgress("valid") ?? [];

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(token);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
  }

  return (
    <>
      <Stepper
        orientation="vertical"
        label={copy.stepsLabel}
        stateLabels={copy.stepStates}
        steps={progress.map(({ step, state }) => ({ label: copy.steps[step], state }))}
      />
      <div className="space-y-1">
        <h2 id={nextId} className="text-base font-semibold">
          {copy.nextTitle}
        </h2>
        <p className="text-sm leading-6 text-muted-foreground">{copy.next}</p>
      </div>
      <p className="text-sm leading-6 text-muted-foreground">{copy.help}</p>
      {/* Opening the app needs an explicit user gesture; nothing launches on page load. */}
      <Button asChild variant="primary" className="w-full">
        <a
          href={`fleetora-merchant://app/activate?token=${token}`}
          rel="noreferrer"
          aria-describedby={hintId}
        >
          {copy.open}
        </a>
      </Button>
      <p id={hintId} className="text-sm leading-6 text-muted-foreground">
        {copy.installHint}
      </p>
      <Button variant="outline" className="w-full" onClick={() => void copyCode()}>
        {copy.copy}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="w-full"
        aria-expanded={showCode}
        aria-controls={codeId}
        onClick={() => setShowCode((value) => !value)}
      >
        {showCode ? copy.hide : copy.show}
      </Button>
      <div id={codeId} hidden={!showCode} className="space-y-2">
        <Label htmlFor="merchant-activation-code">{copy.code}</Label>
        <Input
          id="merchant-activation-code"
          value={showCode ? token : ""}
          readOnly
          dir="ltr"
          onFocus={(event) => event.target.select()}
        />
      </div>
      {feedback && (
        <p role="status" className="text-sm">
          {copy[feedback]}
        </p>
      )}
    </>
  );
}
