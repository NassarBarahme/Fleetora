"use client";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DatePicker, DateRangePicker } from "@/components/ui/date-picker";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { CompanyDialog } from "@/features/companies/company-dialog";
import { useCompanyRequest } from "@/features/companies/company-client";
import { formatDate } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { PLAN_LIMITS, isPlanList, type PlanLimit, type PlatformPlan } from "./plan-contract";
import {
  NOTE_MAX,
  PAYMENT_CURRENCIES,
  REASON_MAX,
  effectiveRaised,
  isSubscription,
  minorDigits,
  type Limits,
  type Subscription,
} from "./subscription-contract";

type Copy = [string, string];
const limitCopy: Record<PlanLimit, Copy> = {
  maxDrivers: ["Drivers", "السائقون"],
  maxStaffUsers: ["Staff users", "مستخدمو الفريق"],
  maxMerchants: ["Merchants", "التجار"],
  maxParcelsPerMonth: ["Parcels per month", "الطرود شهريًا"],
};
const errors: Record<string, Copy> = {
  "archived-plan": ["Archived plans cannot be assigned. Choose an active plan.", "لا يمكن تعيين باقة مؤرشفة. اختر باقة نشطة."],
  stale: ["This subscription changed. It has been reloaded; review and try again.", "تغيّر هذا الاشتراك وأُعيد تحميله؛ راجع وحاول مجددًا."],
  "exception-exists": ["This limit already has an exception. Remove it first.", "لهذا الحد استثناء قائم. أزِله أولًا."],
  "legacy-end": ["Legacy has no end date.", "الباقة القديمة بلا تاريخ انتهاء."],
  "past-end": ["The end date must be today or later.", "يجب أن يكون تاريخ الانتهاء اليوم أو بعده."],
  "not-raised": ["An exception can only raise a limit.", "يمكن للاستثناء رفع الحد فقط."],
  "already-unlimited": ["This limit is already unlimited.", "هذا الحد بلا حدود أصلًا."],
  "invalid-period": ["Check the payment period.", "تحقّق من فترة الدفعة."],
  "invalid-amount": ["Check the amount and currency.", "تحقّق من المبلغ والعملة."],
  invalid: ["Check the fields and try again.", "تحقّق من الحقول وحاول مجددًا."],
  forbidden: ["You don't have permission to manage subscriptions.", "ليست لديك صلاحية لإدارة الاشتراكات."],
  "not-found": ["Not found. Refresh the company.", "غير موجود. حدّث الشركة."],
  changed: ["Your session changed. Refresh before continuing.", "تغيّرت جلستك. حدّث الصفحة قبل المتابعة."],
  unavailable: ["Unable to reach the subscription service. Try again.", "تعذّر الوصول إلى خدمة الاشتراكات. حاول مجددًا."],
};
type Notice = "assigned" | "exception-added" | "exception-removed" | "payment-recorded" | "payment-voided";
const notices: Record<Notice, Copy> = {
  assigned: ["Plan changed.", "تم تغيير الباقة."],
  "exception-added": ["Exception added.", "أُضيف الاستثناء."],
  "exception-removed": ["Exception removed.", "أُزيل الاستثناء."],
  "payment-recorded": ["Payment recorded.", "سُجّلت الدفعة."],
  "payment-voided": ["Payment voided.", "أُلغيت الدفعة."],
};
const stateCopy: Record<"ACTIVE" | "ENDED" | "REMOVED", Copy> = {
  ACTIVE: ["Active", "نشط"],
  ENDED: ["Ended", "منتهٍ"],
  REMOVED: ["Removed", "أُزيل"],
};
type Dialog = "plan" | "exception" | "payment" | null;
type Exception = Subscription["exceptions"][number];
type Payment = Subscription["payments"][number];

/** OD-62..OD-68: a company's platform subscription, SUPER_ADMIN only (OD-55). */
export function CompanySubscription({ companyId }: { companyId: string }) {
  const { locale } = useLocale(),
    ar = locale === "ar",
    c = (en: string, arabic: string) => (ar ? arabic : en),
    pick = ([en, arabic]: Copy) => (ar ? arabic : en),
    request = useCompanyRequest(true),
    titleId = useId();
  const [data, setData] = useState<{ key: number; value: Subscription | null; error: string } | null>(null),
    [reload, setReload] = useState(0),
    [dialog, setDialog] = useState<Dialog>(null),
    [removing, setRemoving] = useState<Exception | null>(null),
    [voiding, setVoiding] = useState<Payment | null>(null),
    [busy, setBusy] = useState(false),
    [formError, setFormError] = useState(""),
    [pageError, setPageError] = useState(""),
    [notice, setNotice] = useState<Notice | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    void request({ action: "subscription", companyId }).then((result) => {
      if (!current) return;
      if (result.status === "ready" && isSubscription(result.data)) setData({ key: reload, value: result.data, error: "" });
      else setData({ key: reload, value: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { current = false; };
  }, [request, companyId, reload]);
  const sub = data?.key === reload ? data.value : data?.value ?? null;

  /** Every write returns the full view; a stale edit reloads it (409, OD-62). */
  const mutate = useCallback(async (operation: Record<string, unknown>, done: Notice, onError: (error: string) => void) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      const result = await request({ ...operation, companyId });
      if (result.status === "ready" && isSubscription(result.data)) {
        setData({ key: reload, value: result.data, error: "" });
        setNotice(done);
        return true;
      }
      const error = result.status === "ready" ? "unavailable" : String(result.status);
      onError(error);
      if (error === "stale") setReload((value) => value + 1);
      return false;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [request, companyId, reload]);
  const openDialog = (next: Dialog) => { setFormError(""); setNotice(null); setDialog(next); };
  const closeDialog = () => { if (!busy) setDialog(null); };
  const date = (value: string | null) => (value ? formatDate(value, locale) : "");
  const period = (payment: Payment) => `${date(payment.periodFrom)} – ${date(payment.periodTo)}`;
  const versionName = (label: { nameAr: string; nameEn: string } | null) => (label ? (ar ? label.nameAr : label.nameEn) : "—");
  const limitValue = (value: number | null) => (value === null ? c("Unlimited", "بلا حدود") : String(value));

  if (!sub) {
    return (
      <section aria-labelledby={titleId} className="space-y-4 rounded-xl border border-border bg-surface p-5">
        <h2 id={titleId} className="text-lg font-semibold">{c("Subscription", "الاشتراك")}</h2>
        {data?.error ? (
          <ErrorState title={c("Subscription could not be loaded", "تعذّر تحميل الاشتراك")} hint={pick(errors[data.error] ?? errors.unavailable)}
            action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />
        ) : (
          <LoadingState>{c("Loading subscription…", "جارٍ تحميل الاشتراك…")}</LoadingState>
        )}
      </section>
    );
  }
  const current = sub.current;
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-6 rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id={titleId} className="text-lg font-semibold">{c("Subscription", "الاشتراك")}</h2>
        {current && <Button variant="primary" disabled={busy} onClick={() => openDialog("plan")}>{c("Change plan", "تغيير الباقة")}</Button>}
      </div>
      <div aria-live="polite">{notice && <p role="status" className="rounded-md border border-success-border bg-success-background p-3 text-sm">{pick(notices[notice])}</p>}</div>
      {pageError && <p role="alert" className="rounded-md border border-danger-border p-3 text-sm text-danger-foreground">{pick(errors[pageError] ?? errors.unavailable)}</p>}

      {current && (
        <dl className="grid gap-4 sm:grid-cols-3">
          <Item label={c("Current plan", "الباقة الحالية")}>
            {versionName(current)} · {c("Version", "الإصدار")} <bdi className="tabular-nums">{current.version}</bdi>
          </Item>
          <Item label={c("Starts", "تاريخ البدء")}><bdi>{date(current.startsOn)}</bdi></Item>
          <Item label={c("Ends", "تاريخ الانتهاء")}>
            {current.endsOn ? <bdi>{date(current.endsOn)}</bdi> : c("No end date", "بلا تاريخ انتهاء")}
            {current.ended && <> <StatusBadge value="ENDED">{c("Ended", "منتهٍ")}</StatusBadge></>}
          </Item>
        </dl>
      )}

      {sub.limits && (
        <div role="group" aria-labelledby={`${titleId}-limits`} className="space-y-3">
          <h3 id={`${titleId}-limits`} className="font-semibold">{c("Effective limits", "الحدود الفعلية")}</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PLAN_LIMITS.map((limit) => (
              <Item key={limit} label={pick(limitCopy[limit])}>
                <bdi className="tabular-nums">{limitValue(sub.limits!.effective[limit])}</bdi>
                {effectiveRaised(sub.limits!, limit) && (
                  <span className="block text-xs text-muted-foreground">{c("Plan", "الباقة")}: <bdi className="tabular-nums">{limitValue(sub.limits!.plan[limit])}</bdi></span>
                )}
              </Item>
            ))}
          </dl>
        </div>
      )}

      <Subsection title={c("Limit exceptions", "استثناءات الحدود")}
        action={current && <Button variant="outline" disabled={busy} onClick={() => openDialog("exception")}>{c("Add exception", "إضافة استثناء")}</Button>}>
        {sub.exceptions.length ? (
          <ul aria-label={c("Limit exceptions", "استثناءات الحدود")} className="divide-y divide-border">
            {sub.exceptions.map((exception) => (
              <li key={exception.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">{pick(limitCopy[exception.limitKey])}: <bdi className="tabular-nums">{limitValue(exception.value)}</bdi>{" "}
                    <StatusBadge value={exception.state}>{pick(stateCopy[exception.state])}</StatusBadge></p>
                  <p className="break-words text-sm">{exception.reason}</p>
                  <p className="text-sm text-muted-foreground">
                    {exception.endsOn ? <>{c("Ends", "ينتهي")} <bdi>{date(exception.endsOn)}</bdi></> : c("No end date", "بلا تاريخ انتهاء")}
                    {" · "}{c("Added by", "أضافه")} {exception.createdByName ?? "—"} · <bdi>{date(exception.createdAt)}</bdi>
                    {exception.removedAt && <> · {c("Removed by", "أزاله")} {exception.removedByName ?? "—"} · <bdi>{date(exception.removedAt)}</bdi></>}
                  </p>
                </div>
                {exception.state !== "REMOVED" && (
                  <Button variant="outline" disabled={busy} aria-label={c(`Remove exception for ${limitCopy[exception.limitKey][0]}`, `إزالة استثناء ${limitCopy[exception.limitKey][1]}`)}
                    onClick={() => { setNotice(null); setPageError(""); setRemoving(exception); }}>
                    {c("Remove", "إزالة")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{c("No exceptions. The plan limits apply.", "لا توجد استثناءات. تُطبَّق حدود الباقة.")}</p>}
      </Subsection>

      <Subsection title={c("Payments", "الدفعات")}
        action={<Button variant="outline" disabled={busy} onClick={() => openDialog("payment")}>{c("Record payment", "تسجيل دفعة")}</Button>}>
        {sub.payments.length ? (
          <ul aria-label={c("Payments", "الدفعات")} className="divide-y divide-border">
            {sub.payments.map((payment) => (
              <li key={payment.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium"><bdi dir="ltr" className="tabular-nums">{payment.amount} {payment.currency}</bdi>{" "}
                    {payment.voidedAt && <StatusBadge value="VOIDED">{c("Voided", "ملغاة")}</StatusBadge>}</p>
                  <p className="text-sm">{c("Period", "الفترة")} <bdi>{period(payment)}</bdi></p>
                  {payment.note && <p className="break-words text-sm">{payment.note}</p>}
                  <p className="text-sm text-muted-foreground">{c("Recorded by", "سجّلها")} {payment.recordedByName ?? "—"} · <bdi>{date(payment.createdAt)}</bdi></p>
                  {payment.voidedAt && (
                    <p className="break-words text-sm text-muted-foreground">
                      {c("Voided by", "ألغاها")} {payment.voidedByName ?? "—"} · <bdi>{date(payment.voidedAt)}</bdi> · {payment.voidReason}
                    </p>
                  )}
                </div>
                {!payment.voidedAt && (
                  <Button variant="outline" disabled={busy} aria-label={c(`Void payment for ${period(payment)}`, `إلغاء الدفعة ${period(payment)}`)}
                    onClick={() => { setFormError(""); setNotice(null); setVoiding(payment); }}>
                    {c("Void", "إلغاء")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{c("No payments recorded.", "لا توجد دفعات مسجّلة.")}</p>}
      </Subsection>

      <Subsection title={c("Plan history", "سجل الباقات")}>
        <ol aria-label={c("Plan history", "سجل الباقات")} className="divide-y divide-border">
          {sub.assignments.map((assignment) => (
            <li key={assignment.id} className="min-w-0 space-y-1 py-3">
              <p className="font-medium">
                {assignment.from ? `${versionName(assignment.from)} ${ar ? "←" : "→"} ` : ""}{versionName(assignment.to)}
                {assignment.to && <> · {c("Version", "الإصدار")} <bdi className="tabular-nums">{assignment.to.version}</bdi></>}
              </p>
              <p className="text-sm">
                <bdi>{date(assignment.startsOn)}</bdi> – {assignment.endsOn ? <bdi>{date(assignment.endsOn)}</bdi> : c("No end date", "بلا تاريخ انتهاء")}
              </p>
              <p className="break-words text-sm">{assignment.reason}</p>
              <p className="text-sm text-muted-foreground">{assignment.actorName ?? c("System", "النظام")} · <bdi>{date(assignment.createdAt)}</bdi></p>
            </li>
          ))}
        </ol>
      </Subsection>

      {current && (
        <PlanDialog open={dialog === "plan"} busy={busy} today={sub.today} error={formError} onClose={closeDialog}
          onSubmit={async (body) => {
            setFormError("");
            if (await mutate({ action: "assignPlan", ...body, expectedSequence: current.sequence }, "assigned", setFormError)) setDialog(null);
          }} />
      )}
      {sub.limits && (
        <ExceptionDialog open={dialog === "exception"} busy={busy} today={sub.today} limits={sub.limits.plan} error={formError} onClose={closeDialog}
          onSubmit={async (body) => {
            setFormError("");
            if (await mutate({ action: "addException", ...body }, "exception-added", setFormError)) setDialog(null);
          }} />
      )}
      <PaymentDialog open={dialog === "payment"} busy={busy} currency={sub.currency} error={formError} onClose={closeDialog}
        onSubmit={async (body) => {
          setFormError("");
          if (await mutate({ action: "recordPayment", ...body }, "payment-recorded", setFormError)) setDialog(null);
        }} />
      <CompanyDialog open={voiding !== null} busy={busy} onOpenChange={(open) => { if (!open && !busy) setVoiding(null); }}
        title={c("Void payment", "إلغاء الدفعة")}
        description={c("The payment stays listed and is marked as voided. This cannot be undone.", "تبقى الدفعة في القائمة وتُعلَّم كملغاة. لا يمكن التراجع عن ذلك.")}>
        {voiding && (
          <form noValidate key={voiding.id} className="space-y-4" onSubmit={async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            setFormError("");
            const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
            if (await mutate({ action: "voidPayment", id: voiding.id, revision: voiding.revision, reason }, "payment-voided", setFormError)) setVoiding(null);
          }}>
            <p className="text-sm"><bdi dir="ltr">{voiding.amount} {voiding.currency}</bdi> · <bdi>{period(voiding)}</bdi></p>
            <fieldset disabled={busy} className="space-y-4">
              <ReasonField id="void-reason" />
              <Button type="submit" variant="danger">{busy ? c("Voiding…", "جارٍ الإلغاء…") : c("Void the payment", "إلغاء الدفعة نهائيًا")}</Button>
            </fieldset>
            {formError && <p role="alert" className="text-sm text-danger-foreground">{pick(errors[formError] ?? errors.unavailable)}</p>}
          </form>
        )}
      </CompanyDialog>
      <ConfirmDialog open={removing !== null} pending={busy} title={c("Remove exception?", "إزالة الاستثناء؟")}
        confirmLabel={c("Remove exception", "إزالة الاستثناء")} cancelLabel={c("Cancel", "إلغاء")}
        onClose={() => { if (!busy) setRemoving(null); }}
        onConfirm={() => {
          if (!removing) return;
          void mutate({ action: "removeException", id: removing.id, revision: removing.revision }, "exception-removed", setPageError).then(() => setRemoving(null));
        }}>
        {removing && c(
          `${limitCopy[removing.limitKey][0]} returns to the plan value. The exception stays in the history as removed.`,
          `يعود حد ${limitCopy[removing.limitKey][1]} إلى قيمة الباقة. يبقى الاستثناء في السجل كمُزال.`,
        )}
      </ConfirmDialog>
    </section>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}
function Subsection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}
function ReasonField({ id }: { id: string }) {
  const { locale } = useLocale();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{locale === "ar" ? "السبب" : "Reason"}</Label>
      <Input id={id} name="reason" required maxLength={REASON_MAX} pattern=".*\S.*"
        title={locale === "ar" ? "أدخل سببًا وليس مسافات فقط." : "Enter a reason, not only spaces."} />
    </div>
  );
}
function FormError({ error }: { error: string }) {
  const { locale } = useLocale();
  if (!error) return null;
  const [en, ar] = errors[error] ?? errors.unavailable;
  return <p role="alert" className="text-sm text-danger-foreground">{locale === "ar" ? ar : en}</p>;
}

type DialogShell = { open: boolean; busy: boolean; error: string; onClose: () => void };
const translate = (locale: string) => (en: string, ar: string) => (locale === "ar" ? ar : en);

/** OD-62/OD-64/OD-65: an active plan's current version from today; Legacy has no end date. */
function PlanDialog({ open, busy, error, onClose, ...form }: DialogShell & Omit<PlanFormProps, "busy" | "error">) {
  const c = translate(useLocale().locale);
  return (
    <CompanyDialog open={open} busy={busy} onOpenChange={(next) => { if (!next) onClose(); }} title={c("Change plan", "تغيير الباقة")}
      description={c("The plan's current version starts today. The change is kept in the plan history.", "يبدأ الإصدار الحالي للباقة اليوم. يُحفظ التغيير في سجل الباقات.")}>
      {open && <PlanForm busy={busy} error={error} {...form} />}
    </CompanyDialog>
  );
}
type PlanFormProps = { busy: boolean; error: string; today: string; onSubmit: (body: { planId: string; endsOn: string | null; reason: string }) => Promise<void> };
function PlanForm({ busy, error, today, onSubmit }: PlanFormProps) {
  const { locale } = useLocale(),
    c = translate(locale),
    request = useCompanyRequest(true);
  const [plan, setPlan] = useState<ComboboxOption | null>(null);
  const legacy = useRef(new Set<string>());
  const [isLegacy, setIsLegacy] = useState(false);
  // UX-01: active plans are searched on the server (Arabic-normalized); archived plans are never offered.
  const search = useCallback(async (query: string) => {
    const result = await request({ action: "plans", status: "ACTIVE", ...(query.trim() ? { search: query.trim() } : {}) });
    if (result.status !== "ready" || !isPlanList(result.data)) throw new Error("Plans unavailable");
    const items: PlatformPlan[] = result.data.items;
    for (const item of items) if (item.legacy) legacy.current.add(item.id);
    return items.map((item) => ({
      value: item.id,
      label: locale === "ar" ? item.nameAr : item.nameEn,
      detail: `${locale === "ar" ? "الإصدار" : "Version"} ${item.version}`,
    }));
  }, [request, locale]);
  return (
    <form noValidate className="space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      if (!plan) return;
      const form = new FormData(event.currentTarget);
      const endsOn = String(form.get("endsOn") ?? "");
      await onSubmit({ planId: plan.value, endsOn: isLegacy || !endsOn ? null : endsOn, reason: String(form.get("reason") ?? "").trim() });
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="subscription-plan">{c("Plan", "الباقة")}</Label>
          <Combobox id="subscription-plan" label={c("Plan", "الباقة")} placeholder={c("Search plans", "ابحث في الباقات")} value={plan}
          onChange={(option) => { setPlan(option); setIsLegacy(option !== null && legacy.current.has(option.value)); }}
          search={search} required locale={locale === "ar" ? "ar" : "en"} invalidMessage={plan ? undefined : c("Choose a plan.", "اختر باقة.")}
          messages={{ loading: c("Loading plans…", "جارٍ تحميل الباقات…"), empty: c("No active plans match.", "لا توجد باقات نشطة مطابقة."), error: c("Plans could not be loaded.", "تعذّر تحميل الباقات.") }} />
        </div>
        <p className="text-sm">{c("Starts today", "تبدأ اليوم")}: <bdi>{formatDate(today, locale)}</bdi></p>
        {isLegacy ? (
          <p className="text-sm text-muted-foreground">{c("Legacy has no end date.", "الباقة القديمة بلا تاريخ انتهاء.")}</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="subscription-ends">{c("End date (optional)", "تاريخ الانتهاء (اختياري)")}</Label>
            <DatePicker id="subscription-ends" name="endsOn" min={today} />
          </div>
        )}
        <ReasonField id="subscription-reason" />
        <Button type="submit" variant="primary">{busy ? c("Saving…", "جارٍ الحفظ…") : c("Save plan change", "حفظ تغيير الباقة")}</Button>
      </fieldset>
      <FormError error={error} />
    </form>
  );
}

/** BR-050/OD-66: raise one limit above the plan value, or make it unlimited. */
function ExceptionDialog({ open, busy, error, onClose, ...form }: DialogShell & Omit<ExceptionFormProps, "busy" | "error">) {
  const c = translate(useLocale().locale);
  return (
    <CompanyDialog open={open} busy={busy} onOpenChange={(next) => { if (!next) onClose(); }} title={c("Add limit exception", "إضافة استثناء للحد")}
      description={c("An exception can only raise a limit for this company. It is audited and can be removed.", "يرفع الاستثناء حدًّا لهذه الشركة فقط. يُسجَّل في التدقيق ويمكن إزالته.")}>
      {open && <ExceptionForm busy={busy} error={error} {...form} />}
    </CompanyDialog>
  );
}
type ExceptionFormProps = {
  busy: boolean; error: string; today: string; limits: Limits;
  onSubmit: (body: { limitKey: PlanLimit; value: number | null; reason: string; endsOn: string | null }) => Promise<void>;
};
function ExceptionForm({ busy, error, today, limits, onSubmit }: ExceptionFormProps) {
  const { locale } = useLocale(),
    c = translate(locale);
  // Unlimited plan limits cannot be raised (OD-66), so they are not offered.
  const raisable = PLAN_LIMITS.filter((key) => limits[key] !== null);
  const [limit, setLimit] = useState<PlanLimit | undefined>(raisable[0]);
  const [unlimited, setUnlimited] = useState(false);
  if (!limit) return <p className="text-sm">{c("Every limit on this plan is already unlimited.", "كل حدود هذه الباقة بلا حدود أصلًا.")}</p>;
  const planValue = limits[limit];
  return (
    <form noValidate className="space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const endsOn = String(form.get("endsOn") ?? "");
      await onSubmit({ limitKey: limit, value: unlimited ? null : Number(form.get("value")), reason: String(form.get("reason") ?? "").trim(), endsOn: endsOn || null });
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="exception-limit">{c("Limit", "الحد")}</Label>
          <Select id="exception-limit" value={limit} onChange={(event) => { const next = raisable.find((key) => key === event.target.value); if (next) setLimit(next); }}>
            {raisable.map((key) => <option key={key} value={key}>{locale === "ar" ? limitCopy[key][1] : limitCopy[key][0]}</option>)}
          </Select>
        </div>
        {planValue !== null && (
          <p className="text-sm text-muted-foreground">{c(`Plan value: ${planValue}. The new limit must be higher.`, `قيمة الباقة: ${planValue}. يجب أن يكون الحد الجديد أعلى.`)}</p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={unlimited} onChange={(event) => setUnlimited(event.target.checked)} className="size-4" />
          {c("Unlimited", "بلا حدود")}
        </label>
        {!unlimited && planValue !== null && (
          <div className="space-y-2">
            <Label htmlFor="exception-value">{c("New limit", "الحد الجديد")}</Label>
            <Input id="exception-value" name="value" type="number" inputMode="numeric" dir="ltr" required min={planValue + 1} max={1_000_000_000} step={1} />
          </div>
        )}
        <ReasonField id="exception-reason" />
        <div className="space-y-2">
          <Label htmlFor="exception-ends">{c("End date (optional)", "تاريخ الانتهاء (اختياري)")}</Label>
          <DatePicker id="exception-ends" name="endsOn" min={today} />
        </div>
        <Button type="submit" variant="primary">{busy ? c("Saving…", "جارٍ الحفظ…") : c("Add the exception", "إضافة الاستثناء")}</Button>
      </fieldset>
      <FormError error={error} />
    </form>
  );
}

/** OD-18/OD-63: a manual payment record in any allowed currency, defaulting to the company's. */
function PaymentDialog({ open, busy, error, onClose, ...form }: DialogShell & Omit<PaymentFormProps, "busy" | "error">) {
  const c = translate(useLocale().locale);
  return (
    <CompanyDialog open={open} busy={busy} onOpenChange={(next) => { if (!next) onClose(); }} title={c("Record payment", "تسجيل دفعة")}
      description={c("A record of a payment received outside Fleetora. No invoice is created.", "سجلّ لدفعة مستلمة خارج Fleetora. لا تُنشأ فاتورة.")}>
      {open && <PaymentForm busy={busy} error={error} {...form} />}
    </CompanyDialog>
  );
}
type PaymentFormProps = {
  busy: boolean; error: string; currency: string;
  onSubmit: (body: { periodFrom: string; periodTo: string; amount: string; currency: string; note: string | null }) => Promise<void>;
};
function PaymentForm({ busy, error, currency, onSubmit }: PaymentFormProps) {
  const { locale } = useLocale(),
    c = translate(locale);
  const [chosen, setChosen] = useState<string>(PAYMENT_CURRENCIES.find((code) => code === currency) ?? "ILS");
  const digits = minorDigits(chosen);
  return (
    <form noValidate className="space-y-4" onSubmit={async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const note = String(form.get("note") ?? "").trim();
      await onSubmit({
        periodFrom: String(form.get("periodFrom") ?? ""), periodTo: String(form.get("periodTo") ?? ""),
        amount: String(form.get("amount") ?? "").trim(), currency: chosen, note: note || null,
      });
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="payment-period">{c("Period", "الفترة")}</Label>
          <DateRangePicker id="payment-period" fromName="periodFrom" toName="periodTo" required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="payment-amount">{c("Amount", "المبلغ")}</Label>
            <Input id="payment-amount" name="amount" inputMode="decimal" dir="ltr" required
              pattern={`(?!0+(?:\\.0+)?$)(?:0|[1-9][0-9]{0,13})(?:\\.[0-9]{1,${digits}})?`}
              title={c(`Enter an amount greater than 0 with up to ${digits} decimals.`, `أدخل مبلغًا أكبر من 0 بحد أقصى ${digits} منازل عشرية.`)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="payment-currency">{c("Currency", "العملة")}</Label>
            <Select id="payment-currency" value={chosen} onChange={(event) => setChosen(event.target.value)}>
              {PAYMENT_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
            </Select>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="payment-note">{c("Note (optional)", "ملاحظة (اختياري)")}</Label>
          <Input id="payment-note" name="note" maxLength={NOTE_MAX} />
        </div>
        <Button type="submit" variant="primary">{busy ? c("Saving…", "جارٍ الحفظ…") : c("Record the payment", "تسجيل الدفعة")}</Button>
      </fieldset>
      <FormError error={error} />
    </form>
  );
}
