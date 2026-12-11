"use client";
import { useEffect, useId, useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { withSessionLock } from "@/lib/auth/session-lock";
import { operationsAction } from "@/features/operations/operations.action";
import type { Scope } from "@/features/operations/operations-contract";
import { custodyBadge, overrideReasonState, OVERRIDE_REASON_MAX, type CustodyInfo } from "./custody-model";

const toneClass = {
  warning: "border-warning-border bg-warning-background text-warning-foreground",
  success: "border-success-border bg-success-subtle text-success",
  info: "border-in-progress-border bg-in-progress-background text-in-progress",
} as const;
const icons = { clock: Clock, check: CheckCircle2, shield: ShieldCheck } as const;

/** OD-234: the custody state as icon plus text (never color alone); nothing when not relevant. */
export function CustodyBadge({ info }: { info: CustodyInfo | null }) {
  const { t } = useLocale();
  const badge = custodyBadge(info);
  if (!badge) return null;
  const Icon = icons[badge.icon];
  const state = t(`custody.state.${badge.state}`);
  return <span data-custody={badge.state} className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-4 ${toneClass[badge.tone]}`}>
    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="sr-only">{t("custody.badgeLabel", { state })}</span>
    <span aria-hidden="true">{state}</span>
  </span>;
}

const failures: Record<string, TranslationKey> = {
  forbidden: "custody.overrideForbidden",
  conflict: "custody.overrideChanged",
  changed: "custody.overrideChanged",
  "not-found": "custody.overrideNotNeeded",
  invalid: "custody.overrideInvalid",
};

/**
 * OD-231: COMPANY_ADMIN confirms custody for the assigned driver with a
 * mandatory reason (1..500 after trimming, live count, submit disabled until
 * valid). Sends only the revision on screen and the reason; never retried.
 */
export function CustodyOverrideDialog({ scope, parcelId, revision, onClose, onSaved }: {
  scope: Scope; parcelId: string; revision: number; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), reasonId = useId(), countId = useId(), errorId = useId();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const check = overrideReasonState(reason);
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit() {
    if (pending || !check.valid) return;
    setPending(true);
    setError(null);
    try {
      const result = await withSessionLock(() =>
        operationsAction(scope, { resource: "parcels", id: parcelId, action: "custody-override", input: { revision, reason: reason.trim() } }));
      if (result.status === "ready") return onSaved();
      setError(failures[result.status] ?? "custody.overrideUnavailable");
    } catch (caught) {
      unstable_rethrow(caught);
      setError("custody.overrideUnavailable");
    } finally {
      setPending(false);
    }
  }
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose} onCancel={(event) => { if (pending) event.preventDefault(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border bg-surface p-6 text-foreground shadow-lg backdrop:bg-sidebar-navy/55">
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }} className="space-y-4">
      <h2 id={titleId} className="text-lg font-semibold text-brand-navy">{t("custody.overrideTitle")}</h2>
      <p className="text-sm leading-6 text-muted-foreground">{t("custody.overrideBody")}</p>
      <div className="space-y-2">
        <Label htmlFor={reasonId}>{t("custody.reason")}</Label>
        <textarea id={reasonId} name="reason" required maxLength={OVERRIDE_REASON_MAX} rows={4} value={reason}
          aria-describedby={`${countId}${error ? ` ${errorId}` : ""}`} aria-invalid={error === "custody.overrideInvalid" || undefined}
          onChange={(event) => setReason(event.target.value)} disabled={pending}
          className="min-h-24 w-full rounded-md border border-[var(--control-border)] bg-surface px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50" />
        <p id={countId} className="text-xs text-muted-foreground" aria-live="polite">
          <bdi dir="ltr" className="tabular-nums">{t("custody.reasonCount", { count: String(check.length), max: String(OVERRIDE_REASON_MAX) })}</bdi>
          {!check.valid && reason.length > 0 && <> · {t("custody.reasonRequired")}</>}
        </p>
      </div>
      {error && <p id={errorId} role="alert" className="rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">{t(error)}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => dialog.current?.close()}>{t("custody.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={pending || !check.valid}>{t("custody.overrideSubmit")}</Button>
      </div>
    </form>
  </dialog>;
}
