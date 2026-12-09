"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { FormError, PaymentDialog, PlanDialog, ReasonField } from "@/features/plans/company-subscription";
import { isSubscription, type Subscription } from "@/features/plans/subscription-contract";
import { formatDate } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { useCompanyRequest } from "./company-client";
import type { Company } from "./company-contract";
import { CompanyDialog } from "./company-dialog";
import { QUICK_ACTIONS, extendBlockCopy, extendBlocked, extendBody, extendCheck, extendCheckCopy, quickActionCopy, type ExtendCheck, type QuickAction } from "./company-quick-actions-model";

type Loaded = { key: string; value: Subscription | null; error: string };

/**
 * Companies list row menu: extend the subscription, record a manual payment, change the plan. Every action
 * opens the same form and calls the same endpoint as the Subscription tab, which audits it (SUPER_ADMIN only).
 */
export function CompanyQuickActions({ company, onDone }: { company: Company; onDone: (message: [string, string]) => void }) {
  const { locale } = useLocale(), ar = locale === "ar";
  const c = (en: string, arabic: string) => (ar ? arabic : en), pick = ([en, arabic]: [string, string]) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const [action, setAction] = useState<QuickAction | null>(null);
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false), [formError, setFormError] = useState("");
  const lock = useRef(false);
  const key = `${company.id}|${action}|${reload}`;
  useEffect(() => {
    if (!action) return;
    let active = true;
    void request({ action: "subscription", companyId: company.id }).then((result) => {
      if (!active) return;
      setLoaded(result.status === "ready" && isSubscription(result.data)
        ? { key, value: result.data, error: "" }
        : { key, value: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { active = false; };
  }, [request, company.id, action, key]);
  const sub = loaded?.key === key ? loaded.value : null;
  const loadError = loaded?.key === key ? loaded.error : "";
  const close = () => { if (!busy) { setAction(null); setFormError(""); setLoaded(null); } };
  const open = (next: QuickAction) => { setFormError(""); setLoaded(null); setAction(next); };

  /** One write through the existing subscription endpoints; a stale view reloads (409, OD-62). */
  const mutate = useCallback(async (operation: Record<string, unknown>, done: [string, string]) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setFormError("");
    try {
      const result = await request({ ...operation, companyId: company.id });
      if (result.status === "ready" && isSubscription(result.data)) { setAction(null); setLoaded(null); onDone(done); return; }
      const error = result.status === "ready" ? "unavailable" : String(result.status);
      setFormError(error);
      if (error === "stale") { setLoaded(null); setReload((value) => value + 1); }
    } finally { setBusy(false); lock.current = false; }
  }, [request, company.id, onDone]);

  const shell = action && !sub;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="min-h-10 min-w-10" aria-label={c(`Quick actions for ${company.name}`, `إجراءات سريعة لـ ${company.name}`)}><MoreHorizontal aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {QUICK_ACTIONS.map((item) => <DropdownMenuItem key={item} onSelect={() => open(item)}
            className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary">{pick(quickActionCopy[item].label)}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      {shell && (
        <CompanyDialog open busy={false} onOpenChange={(next) => { if (!next) close(); }} title={pick(quickActionCopy[action].title)} description={company.name}>
          {loadError
            ? <ErrorState title={c("Subscription could not be loaded", "تعذّر تحميل الاشتراك")} action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />
            : <LoadingState>{c("Loading subscription…", "جارٍ تحميل الاشتراك…")}</LoadingState>}
        </CompanyDialog>
      )}
      {sub?.current && action === "plan" && (
        <PlanDialog open busy={busy} today={sub.today} error={formError} onClose={close}
          onSubmit={(body) => mutate({ action: "assignPlan", ...body, expectedSequence: sub.current?.sequence }, ["Plan changed.", "تم تغيير الباقة."])} />
      )}
      {sub && action === "payment" && (
        <PaymentDialog open busy={busy} currency={sub.currency} error={formError} onClose={close}
          onSubmit={(body) => mutate({ action: "recordPayment", ...body }, ["Payment recorded.", "سُجّلت الدفعة."])} />
      )}
      {sub?.current && action === "extend" && (
        <ExtendDialog subscription={sub} company={company} busy={busy} error={formError} onClose={close}
          onSubmit={(endsOn, reason) => mutate(extendBody(sub.current!, endsOn, reason), ["Subscription extended.", "تم تمديد الاشتراك."])} />
      )}
      {sub && !sub.current && action && (
        <CompanyDialog open busy={false} onOpenChange={(next) => { if (!next) close(); }} title={pick(quickActionCopy[action].title)} description={company.name}>
          <p className="text-sm">{c("This company has no plan yet. Open the company to assign one.", "لا توجد باقة لهذه الشركة بعد. افتح الشركة لتعيين باقة.")}</p>
        </CompanyDialog>
      )}
    </>
  );
}

function ExtendDialog({ subscription, company, busy, error, onClose, onSubmit }: {
  subscription: Subscription; company: Company; busy: boolean; error: string; onClose: () => void; onSubmit: (endsOn: string, reason: string) => Promise<void>;
}) {
  const { locale } = useLocale(), ar = locale === "ar";
  const c = (en: string, arabic: string) => (ar ? arabic : en), pick = ([en, arabic]: [string, string]) => (ar ? arabic : en);
  const current = subscription.current!;
  const blocked = extendBlocked(current);
  const [check, setCheck] = useState<ExtendCheck>("ok");
  const copy = quickActionCopy.extend;
  return (
    <CompanyDialog open busy={busy} onOpenChange={(next) => { if (!next) onClose(); }} title={pick(copy.title)} description={pick(copy.description)}>
      <p className="mb-4 text-sm"><bdi className="font-medium">{company.name}</bdi> · {ar ? current.nameAr : current.nameEn} · {c("Version", "الإصدار")} <bdi className="tabular-nums">{current.version}</bdi>
        {current.endsOn && <> · {c("Ends", "ينتهي")} <bdi>{formatDate(current.endsOn, locale)}</bdi></>}</p>
      {blocked ? <p role="status" className="text-sm">{pick(extendBlockCopy[blocked])}</p> : (
        <form noValidate className="space-y-4" onSubmit={async (event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const endsOn = String(form.get("endsOn") ?? ""), reason = String(form.get("reason") ?? "").trim();
          const result = extendCheck(current, subscription.today, endsOn);
          if (result !== "ok") { setCheck(result); return; }
          if (!reason) return;
          setCheck("ok");
          await onSubmit(endsOn, reason);
        }}>
          <fieldset disabled={busy} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="extend-ends">{c("New end date", "تاريخ الانتهاء الجديد")}</Label>
              <DatePicker id="extend-ends" name="endsOn" min={current.endsOn && current.endsOn > subscription.today ? current.endsOn : subscription.today} />
            </div>
            <ReasonField id="extend-reason" />
            <Button type="submit" variant="primary">{busy ? c("Saving…", "جارٍ الحفظ…") : c("Extend subscription", "تمديد الاشتراك")}</Button>
          </fieldset>
          {check !== "ok" && <p role="alert" className="text-sm text-danger-foreground">{pick(extendCheckCopy[check])}</p>}
          <FormError error={error} />
        </form>
      )}
    </CompanyDialog>
  );
}
