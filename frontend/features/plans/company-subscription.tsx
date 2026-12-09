"use client";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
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
import { nameConfirmed } from "@/features/companies/typed-confirmation";
import { TypedNameField } from "@/features/companies/typed-name-field";
import { useCompanyRequest } from "@/features/companies/company-client";
import { formatDate } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { PLAN_LIMITS, isPlanList, type PlanLimit, type PlatformPlan } from "./plan-contract";
import {
  NOTE_MAX,
  PAYMENT_CURRENCIES,
  REASON_MAX,
  isSubscription,
  minorDigits,
  type Limits,
  type Subscription,
} from "./subscription-contract";
import { LIMIT_LABELS } from "./limit-copy";
import { lastPayment, planChip, type PlanChip } from "./subscription-view";

type Copy = [string, string];
const limitCopy: Record<PlanLimit, Copy> = LIMIT_LABELS;
export const errors: Record<string, Copy> = {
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
type Dialog = "plan" | "exception" | "payment" | null;
type Exception = Subscription["exceptions"][number];
type Payment = Subscription["payments"][number];

/** OD-62..OD-68: a company's platform subscription, SUPER_ADMIN only (OD-55). */
/** `planRequest`: incremented by the page header (OD-74) to open the plan dialog. */
export function CompanySubscription({ companyId, companyName, planRequest = 0 }: { companyId: string; companyName: string; planRequest?: number }) {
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
    [typedName, setTypedName] = useState(""),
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
  // OD-74: the header primary action opens this section's plan dialog once the subscription is loaded.
  const [handledPlanRequest, setHandledPlanRequest] = useState(0);
  if (planRequest > handledPlanRequest && sub?.current) { setHandledPlanRequest(planRequest); openDialog("plan"); }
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
  const chip = current ? planChip(current, sub.today) : null;
  const limits = sub.limits;
  const paid = lastPayment(sub.payments);
  const exceptionFor = (key: PlanLimit) => sub.exceptions.find((exception) => exception.limitKey === key && exception.state !== "REMOVED") ?? null;
  // OD-99: GRACE and READ_ONLY replace "Ended" (amends OD-78).
  const chipLabel = (value: PlanChip) => value.status === "READ_ONLY" ? c("Read-only", "للقراءة فقط")
    : value.status === "GRACE" ? (value.daysLeft === 0 ? c("Grace ends today", "تنتهي فترة السماح اليوم") : c(`Grace, ${value.daysLeft} days left`, `فترة سماح، متبقٍ ${value.daysLeft} يومًا`))
    : value.status === "ENDING_SOON" ? (value.daysLeft === 0 ? c("Ends today", "تنتهي اليوم") : c(`Ends in ${value.daysLeft} days`, `تنتهي خلال ${value.daysLeft} يومًا`))
    : c("Active", "نشطة");
  const removeMenu = (exception: Exception) => <RowMenu label={c(`Actions for ${limitCopy[exception.limitKey][0]}`, `إجراءات ${limitCopy[exception.limitKey][1]}`)} disabled={busy}
    items={[{ label: c("Remove exception", "إزالة الاستثناء"), onSelect: () => { setNotice(null); setPageError(""); setRemoving(exception); } }]} />;
  const voidMenu = (payment: Payment) => <RowMenu label={c(`Actions for payment ${period(payment)}`, `إجراءات الدفعة ${period(payment)}`)} disabled={busy}
    items={[{ label: c("Void payment", "إلغاء الدفعة"), onSelect: () => { setFormError(""); setNotice(null); setTypedName(""); setVoiding(payment); } }]} />;
  const exceptionText = (exception: Exception | null) => exception ? <>
    <bdi className="tabular-nums font-medium">{limitValue(exception.value)}</bdi>
    {exception.endsOn && <> · {c("until", "حتى")} <bdi>{date(exception.endsOn)}</bdi></>}
    {exception.state === "ENDED" && <> <StatusBadge value="ENDED">{c("Ended", "منتهٍ")}</StatusBadge></>}
    <span className="block break-words text-xs text-muted-foreground">{exception.reason}</span>
  </> : "—";
  const paymentStatus = (payment: Payment) => <>
    <StatusBadge value={payment.voidedAt ? "VOIDED" : "RECORDED"}>{payment.voidedAt ? c("Voided", "ملغاة") : c("Recorded", "مسجّلة")}</StatusBadge>
    {payment.voidedAt && <span className="mt-1 block break-words text-xs text-muted-foreground">{payment.voidReason} · {payment.voidedByName ?? "—"}</span>}
  </>;
  const amount = (payment: Payment) => <>
    <bdi dir="ltr" className="tabular-nums font-medium">{payment.amount} {payment.currency}</bdi>
    {payment.note && <span className="block break-words text-xs text-muted-foreground">{payment.note}</span>}
  </>;
  const cardHeader = (id: string, title: string, action?: ReactNode) => <div className="flex flex-wrap items-center justify-between gap-3">
    <h3 id={id} className="text-lg font-semibold text-brand-navy">{title}</h3>{action}
  </div>;
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-4">
      <h2 id={titleId} className="sr-only">{c("Subscription", "الاشتراك")}</h2>
      <div aria-live="polite">{notice && <p role="status" className="rounded-md border border-success-border bg-success-background p-3 text-sm">{pick(notices[notice])}</p>}</div>
      {pageError && <p role="alert" className="rounded-md border border-danger-border p-3 text-sm text-danger-foreground">{pick(errors[pageError] ?? errors.unavailable)}</p>}

      {current && chip && (
        <Card aria-labelledby={`${titleId}-current`} className="space-y-4">
          {cardHeader(`${titleId}-current`, c("Current plan", "الباقة الحالية"),
            <Button variant="outline" disabled={busy} onClick={() => openDialog("plan")}>{c("Change plan", "تغيير الباقة")}</Button>)}
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold">{versionName(current)} · {c("Version", "الإصدار")} <bdi className="tabular-nums">{current.version}</bdi></span>
            <StatusBadge value={chip.status}>{chipLabel(chip)}</StatusBadge>
          </p>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label={c("Starts", "تاريخ البدء")}><bdi>{date(current.startsOn)}</bdi></Fact>
            <Fact label={c("Ends", "تاريخ الانتهاء")}>{current.endsOn ? <bdi>{date(current.endsOn)}</bdi> : c("No end date", "بلا تاريخ انتهاء")}</Fact>
            <Fact label={c("Days left", "الأيام المتبقية")}>{chip.daysLeft === null ? "—" : <bdi className="tabular-nums">{chip.daysLeft}</bdi>}</Fact>
            <Fact label={c("Last payment", "آخر دفعة")}>{paid ? <bdi>{date(paid.createdAt)}</bdi> : c("None yet", "لا يوجد بعد")}</Fact>
          </dl>
        </Card>
      )}

      {limits && (
        <Card aria-labelledby={`${titleId}-limits`} className="space-y-4">
          {cardHeader(`${titleId}-limits`, c("Limits", "الحدود"),
            current ? <Button variant="outline" disabled={busy} onClick={() => openDialog("exception")}>{c("Add exception", "إضافة استثناء")}</Button> : undefined)}
          <div className="hidden sm:block">
            <Table aria-label={c("Limit values", "قيم الحدود")}>
              <thead><tr>
                {[c("Limit", "الحد"), c("Plan", "الباقة"), c("Exception", "الاستثناء"), c("Effective", "الفعلي")].map((label) => <TableHead key={label}>{label}</TableHead>)}
                <TableHead><span className="sr-only">{c("Actions", "الإجراءات")}</span></TableHead>
              </tr></thead>
              <tbody>
                {PLAN_LIMITS.map((limit) => {
                  const exception = exceptionFor(limit);
                  return <tr key={limit}>
                    <TableCell className="font-medium">{pick(limitCopy[limit])}</TableCell>
                    <TableCell><bdi className="tabular-nums">{limitValue(limits.plan[limit])}</bdi></TableCell>
                    <TableCell className="max-w-72">{exceptionText(exception)}</TableCell>
                    <TableCell className="font-semibold"><bdi className="tabular-nums">{limitValue(limits.effective[limit])}</bdi></TableCell>
                    <TableCell className="text-end">{exception && removeMenu(exception)}</TableCell>
                  </tr>;
                })}
              </tbody>
            </Table>
          </div>
          <ul aria-label={c("Limits", "الحدود")} className="space-y-3 sm:hidden">
            {PLAN_LIMITS.map((limit) => {
              const exception = exceptionFor(limit);
              return <li key={limit} className="rounded-lg border p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold">{pick(limitCopy[limit])}</p>
                  {exception && removeMenu(exception)}
                </div>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{c("Plan", "الباقة")}</dt><dd><bdi className="tabular-nums">{limitValue(limits.plan[limit])}</bdi></dd>
                  <dt className="text-muted-foreground">{c("Exception", "الاستثناء")}</dt><dd className="min-w-0">{exceptionText(exception)}</dd>
                  <dt className="text-muted-foreground">{c("Effective", "الفعلي")}</dt><dd className="font-semibold"><bdi className="tabular-nums">{limitValue(limits.effective[limit])}</bdi></dd>
                </dl>
              </li>;
            })}
          </ul>
        </Card>
      )}

      <Card aria-labelledby={`${titleId}-payments`} className="space-y-4">
        {cardHeader(`${titleId}-payments`, c("Payments", "الدفعات"),
          sub.payments.length ? <Button variant="outline" disabled={busy} onClick={() => openDialog("payment")}>{c("Record payment", "تسجيل دفعة")}</Button> : undefined)}
        {sub.payments.length ? <>
          <div className="hidden sm:block">
            <Table aria-label={c("Payment records", "سجلات الدفع")}>
              <thead><tr>
                {[c("Period", "الفترة"), c("Amount", "المبلغ"), c("Recorded by", "سجّلها"), c("Date", "التاريخ"), c("Status", "الحالة")].map((label) => <TableHead key={label}>{label}</TableHead>)}
                <TableHead><span className="sr-only">{c("Actions", "الإجراءات")}</span></TableHead>
              </tr></thead>
              <tbody>
                {sub.payments.map((payment) => <tr key={payment.id}>
                  <TableCell className="whitespace-nowrap"><bdi>{period(payment)}</bdi></TableCell>
                  <TableCell className="max-w-56">{amount(payment)}</TableCell>
                  <TableCell>{payment.recordedByName ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap"><bdi>{date(payment.createdAt)}</bdi></TableCell>
                  <TableCell className="max-w-56">{paymentStatus(payment)}</TableCell>
                  <TableCell className="text-end">{!payment.voidedAt && voidMenu(payment)}</TableCell>
                </tr>)}
              </tbody>
            </Table>
          </div>
          <ul aria-label={c("Payments", "الدفعات")} className="space-y-3 sm:hidden">
            {sub.payments.map((payment) => <li key={payment.id} className="rounded-lg border p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">{amount(payment)}</div>
                {!payment.voidedAt && voidMenu(payment)}
              </div>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">{c("Period", "الفترة")}</dt><dd><bdi>{period(payment)}</bdi></dd>
                <dt className="text-muted-foreground">{c("Recorded by", "سجّلها")}</dt><dd>{payment.recordedByName ?? "—"}</dd>
                <dt className="text-muted-foreground">{c("Date", "التاريخ")}</dt><dd><bdi>{date(payment.createdAt)}</bdi></dd>
                <dt className="text-muted-foreground">{c("Status", "الحالة")}</dt><dd className="min-w-0">{paymentStatus(payment)}</dd>
              </dl>
            </li>)}
          </ul>
        </> : <EmptyState title={c("No payments recorded", "لا توجد دفعات مسجّلة")} hint={c("Record a payment received outside Fleetora. No invoice is created.", "سجّل دفعة مستلمة خارج Fleetora. لا تُنشأ فاتورة.")}
          action={<Button variant="outline" disabled={busy} onClick={() => openDialog("payment")}>{c("Record payment", "تسجيل دفعة")}</Button>} />}
      </Card>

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
            if (!nameConfirmed(typedName, companyName)) return;
            const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
            if (await mutate({ action: "voidPayment", id: voiding.id, revision: voiding.revision, reason }, "payment-voided", setFormError)) setVoiding(null);
          }}>
            <p className="text-sm"><bdi dir="ltr">{voiding.amount} {voiding.currency}</bdi> · <bdi>{period(voiding)}</bdi></p>
            <fieldset disabled={busy} className="space-y-4">
              <ReasonField id="void-reason" />
              <TypedNameField name={companyName} value={typedName} onChange={setTypedName} />
              <Button type="submit" variant="danger" disabled={!nameConfirmed(typedName, companyName)}>{busy ? c("Voiding…", "جارٍ الإلغاء…") : c("Void the payment", "إلغاء الدفعة نهائيًا")}</Button>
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words font-medium">{children}</dd>
    </div>
  );
}
/** The row menu (List page pattern): only the actions allowed for that row. */
function RowMenu({ label, items, disabled }: { label: string; items: { label: string; onSelect: () => void }[]; disabled: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-h-10 min-w-10" aria-label={label} disabled={disabled}><MoreHorizontal aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => <DropdownMenuItem key={item.label} onSelect={item.onSelect} className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary">{item.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function ReasonField({ id }: { id: string }) {
  const { locale } = useLocale();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{locale === "ar" ? "السبب" : "Reason"}</Label>
      <Input id={id} name="reason" required maxLength={REASON_MAX} pattern=".*\S.*"
        title={locale === "ar" ? "أدخل سببًا وليس مسافات فقط." : "Enter a reason, not only spaces."} />
    </div>
  );
}
export function FormError({ error }: { error: string }) {
  const { locale } = useLocale();
  if (!error) return null;
  const [en, ar] = errors[error] ?? errors.unavailable;
  return <p role="alert" className="text-sm text-danger-foreground">{locale === "ar" ? ar : en}</p>;
}

type DialogShell = { open: boolean; busy: boolean; error: string; onClose: () => void };
const translate = (locale: string) => (en: string, ar: string) => (locale === "ar" ? ar : en);

/** OD-62/OD-64/OD-65: an active plan's current version from today; Legacy has no end date. */
export function PlanDialog({ open, busy, error, onClose, ...form }: DialogShell & Omit<PlanFormProps, "busy" | "error">) {
  const c = translate(useLocale().locale);
  return (
    <CompanyDialog open={open} busy={busy} onOpenChange={(next) => { if (!next) onClose(); }} title={c("Change plan", "تغيير الباقة")}
      description={c("The plan's current version starts today. The change is kept in the company History.", "يبدأ الإصدار الحالي للباقة اليوم. يُحفظ التغيير في سجل الشركة.")}>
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
export function PaymentDialog({ open, busy, error, onClose, ...form }: DialogShell & Omit<PaymentFormProps, "busy" | "error">) {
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
