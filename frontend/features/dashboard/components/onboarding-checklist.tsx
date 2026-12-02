"use client";
import Link from "next/link";
import { Fragment, type ReactElement } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import type { SessionUser } from "@/lib/auth/session.types";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { onboardingLinks, type OnboardingStatus, type OnboardingStep } from "../onboarding-contract";
import { useOnboarding } from "../use-onboarding";

const copy: Record<OnboardingStep, { title: TranslationKey; hint: TranslationKey; action: TranslationKey }> = {
  HEADQUARTERS: { title: "onboarding.step.HEADQUARTERS", hint: "onboarding.step.HEADQUARTERS.hint", action: "onboarding.step.HEADQUARTERS.action" },
  PRICED_ZONE: { title: "onboarding.step.PRICED_ZONE", hint: "onboarding.step.PRICED_ZONE.hint", action: "onboarding.step.PRICED_ZONE.action" },
  DRIVER_APP: { title: "onboarding.step.DRIVER_APP", hint: "onboarding.step.DRIVER_APP.hint", action: "onboarding.step.DRIVER_APP.action" },
  MERCHANT: { title: "onboarding.step.MERCHANT", hint: "onboarding.step.MERCHANT.hint", action: "onboarding.step.MERCHANT.action" },
  FIRST_PARCEL: { title: "onboarding.step.FIRST_PARCEL", hint: "onboarding.step.FIRST_PARCEL.hint", action: "onboarding.step.FIRST_PARCEL.action" },
};

/**
 * OD-47 placement: a visible checklist is the first Overview section; while it is hidden,
 * complete, loading or failed, Live Tracking stays first. Keys keep the live map mounted
 * when the order changes.
 */
export function OverviewLead({ user, tracking }: { user: SessionUser; tracking: ReactElement }) {
  const onboarding = useOnboarding(user);
  const visible = onboarding.result?.status === "ready" && onboarding.result.data.visible;
  const checklist = <OnboardingChecklist key="onboarding" state={onboarding} />;
  const fleet = <Fragment key="tracking">{tracking}</Fragment>;
  return <>{visible ? [checklist, fleet] : [fleet, checklist]}</>;
}

/** OD-47/OD-49: Company Admin "Get started" checklist; renders nothing for other roles. */
function OnboardingChecklist({ state }: { state: ReturnType<typeof useOnboarding> }) {
  const { t } = useLocale();
  const { allowed, result, retry, dismiss, dismissing, dismissFailed } = state;
  if (!allowed) return null;
  if (!result) return <LoadingState>{t("onboarding.loading")}</LoadingState>;
  if (result.status === "forbidden") return null;
  if (result.status !== "ready")
    return (
      <ErrorState
        title={t("onboarding.failed")}
        hint={t("onboarding.failedHint")}
        action={<Button variant="outline" onClick={retry}>{t("onboarding.retry")}</Button>}
      />
    );
  if (!result.data.visible) return null;
  return <Checklist data={result.data} dismiss={dismiss} dismissing={dismissing} dismissFailed={dismissFailed} />;
}

function Checklist({
  data,
  dismiss,
  dismissing,
  dismissFailed,
}: {
  data: OnboardingStatus;
  dismiss: () => void;
  dismissing: boolean;
  dismissFailed: boolean;
}) {
  const { t } = useLocale();
  const progress = t("onboarding.progress", { completed: data.completed, total: data.total });
  return (
    <Card>
      <section aria-labelledby="onboarding-title" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="onboarding-title" className="text-lg font-semibold text-brand-navy">{t("onboarding.title")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("onboarding.hint")}</p>
          </div>
          <Button variant="ghost" onClick={dismiss} disabled={dismissing}>
            {t("onboarding.dismiss")}
          </Button>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium tabular-nums">{progress}</p>
          <div
            role="progressbar"
            aria-label={t("onboarding.progressLabel")}
            aria-valuemin={0}
            aria-valuemax={data.total}
            aria-valuenow={data.completed}
            aria-valuetext={progress}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-brand-navy" style={{ width: `${(data.completed / data.total) * 100}%` }} />
          </div>
        </div>
        {dismissFailed && <p role="alert" className="text-sm text-destructive">{t("onboarding.dismissFailed")}</p>}
        <ol className="divide-y rounded-md border">
          {data.steps.map(({ step, done, progress: merchantProgress }) => (
            <li key={step} className="flex flex-wrap items-center gap-3 p-4">
              <span
                aria-hidden="true"
                className={done
                  ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-navy text-sidebar-foreground"
                  : "size-6 shrink-0 rounded-full border border-border-strong"}
              >
                {done && <Check className="size-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className={done ? "text-sm text-muted-foreground" : "text-sm font-medium"}>
                  {t(copy[step].title)}
                  {done && <span className="sr-only"> — {t("onboarding.done")}</span>}
                </p>
                {!done && <p className="mt-0.5 text-xs text-muted-foreground">{t(copy[step].hint)}</p>}
                {merchantProgress && merchantProgress.invited > 0 && (
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    {t("onboarding.step.MERCHANT.progress", merchantProgress)}
                  </p>
                )}
              </div>
              {!done && (
                <Button asChild variant="outline" size="sm">
                  <Link href={onboardingLinks[step]}>{t(copy[step].action)}</Link>
                </Button>
              )}
            </li>
          ))}
        </ol>
      </section>
    </Card>
  );
}
