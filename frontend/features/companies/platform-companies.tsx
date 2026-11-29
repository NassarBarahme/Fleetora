"use client";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/date-time";
import { Select } from "@/components/ui/select";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { SessionGate } from "@/features/auth/session/session-gate";
import { PlatformShell } from "@/features/platform/platform-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { readCompanyList } from "./company-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CompanyDialog } from "./company-dialog";
import { useLocale } from "@/lib/i18n";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import {
  isPlatformMe,
  record,
  type PlatformMe,
} from "@/features/platform/platform-contract";
import { useCompanyRequest } from "./company-client";
import {
  isCompany,
  isCompanyDetails,
  type Company,
  type CompanyDetails,
} from "./company-contract";
import { CompanyFields, basicCompanyInput } from "./company-fields";
import { companyErrors, companyStatuses, companyEvents } from "./company-copy";
type PageData = { items: Company[]; page: number; hasNext: boolean };
type CompanyTransition = "approve" | "reject" | "suspend" | "reactivate";
type Copy = [string, string];
const transitionCopy: Record<
  CompanyTransition,
  { title: Copy; description: Copy; confirm: Copy; done: Copy }
> = {
  approve: {
    title: ["Approve company", "الموافقة على الشركة"],
    description: [
      "The company and its administrators will be able to operate immediately.",
      "ستتمكن الشركة ومديروها من العمل فوراً.",
    ],
    confirm: ["Confirm approval", "تأكيد الموافقة"],
    done: [
      "Company approved. Its administrators can now use the workspace.",
      "تمت الموافقة على الشركة. يمكن لمديريها الآن استخدام مساحة العمل.",
    ],
  },
  reject: {
    title: ["Reject company", "رفض الشركة"],
    description: [
      "Explain what the company administrator needs to correct before resubmitting.",
      "وضّح ما يجب على مدير الشركة تصحيحه قبل إعادة التقديم.",
    ],
    confirm: ["Confirm reject", "تأكيد الرفض"],
    done: [
      "Registration rejected. The administrator can see your reason and resubmit.",
      "رُفض التسجيل. يمكن للمدير رؤية السبب وإعادة التقديم.",
    ],
  },
  suspend: {
    title: ["Suspend company", "إيقاف الشركة"],
    description: [
      "Access will be revoked immediately. Existing parcels and financial obligations will be preserved.",
      "سيُلغى الوصول فورًا مع الاحتفاظ بالطرود والالتزامات المالية الحالية.",
    ],
    confirm: ["Confirm suspend", "تأكيد الإيقاف"],
    done: [
      "Company suspended. Access stays blocked until it is reactivated.",
      "أُوقفت الشركة. يبقى الوصول محظوراً حتى إعادة تفعيلها.",
    ],
  },
  reactivate: {
    title: ["Reactivate company", "إعادة تفعيل الشركة"],
    description: [
      "Company access will be restored immediately.",
      "سيُستعاد وصول الشركة فوراً.",
    ],
    confirm: ["Confirm reactivation", "تأكيد إعادة التفعيل"],
    done: ["Company reactivated.", "أُعيد تفعيل الشركة."],
  },
};
export function PlatformCompanies({ id, initialStatus = "" }: { id?: string; initialStatus?: string }) {
  const { locale } = useLocale();
  return (
    <SessionGate loginPath="/platform/login">
      {(user) =>
        user.role === "PLATFORM_ADMIN" ? (
          <Companies key={`${user.id}:${id ?? "directory"}:${initialStatus}`} id={id} initialStatus={initialStatus} />
        ) : (
          <main className="p-8">
            <p role="alert">
              {locale === "ar"
                ? "يلزم حساب منصة Fleetora للوصول."
                : "Platform access required"}
            </p>
            <Link href="/app">
              {locale === "ar" ? "العودة إلى الشركة" : "Back to company"}
            </Link>
          </main>
        )
      }
    </SessionGate>
  );
}
function Companies({ id, initialStatus }: { id?: string; initialStatus: string }) {
  const { locale } = useLocale(),
    c = (en: string, ar: string) => (locale === "ar" ? ar : en),
    request = useCompanyRequest(true),
    search = useDebouncedSearch();
  const [identity, setIdentity] = useState<PlatformMe | null>(null),
    [data, setData] = useState<PageData | null>(null),
    [details, setDetails] = useState<CompanyDetails | null>(null),
    [error, setError] = useState(""),
    [completedRead, setCompletedRead] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [page, setPage] = useState(1),
    [status, setStatus] = useState(() => ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"].includes(initialStatus) ? initialStatus : ""),
    [reload, setReload] = useState(0),
    [create, setCreate] = useState(false),
    [confirmAction, setConfirmAction] = useState<CompanyTransition | null>(
      null,
    ),
    [notice, setNotice] = useState<CompanyTransition | null>(null),
    [invitation, setInvitation] = useState<{
      url?: string;
      delivery: string;
    } | null>(null),
    [copied, setCopied] = useState(false);
  const lock = useRef(false);
  const [totalResult, setTotalResult] = useState<{ key: string; total: number | null; status: string } | null>(null);
  const totalKey = JSON.stringify([status, search.search, reload]);
  const total = totalResult?.key === totalKey ? totalResult.total : null;
  useEffect(() => {
    let current = true;
    request({ action: "me" }).then((result) => {
      if (!current) return;
      if (result.status === "ready" && isPlatformMe(result.data)) {
        setIdentity(result.data);
        if (result.data.role === "BILLING") {
          setError("forbidden");
        }
      } else {
        setError(String(result.status));
      }
    });
    return () => {
      current = false;
    };
  }, [request]);
  const readable = identity && identity.role !== "BILLING",
    writable =
      identity &&
      (identity.role === "SUPER_ADMIN" || identity.role === "COMPANY_MANAGER");
  useEffect(() => {
    if (id || !readable) return;
    let cancelled = false;
    void readCompanyList(request, { status, search: search.search }, () => cancelled).then(result => {
      if (cancelled) return;
      setTotalResult({ key: totalKey, total: result.total, status: result.status });
    });
    return () => { cancelled = true; };
  }, [id, readable, status, search.search, reload, request, totalKey]);
  const readKey = JSON.stringify([id, page, status, search.search, reload]);
  const loading =
    (!identity && !error) || (!!readable && completedRead !== readKey);
  useEffect(() => {
    if (!readable) return;
    let current = true;
    request(
      id
        ? { action: "company", id }
        : {
            action: "companies",
            page,
            pageSize: 25,
            search: search.search,
            status,
          },
    ).then((result) => {
      if (!current) return;
      setCompletedRead(readKey);
      setError("");
      if (result.status !== "ready") {
        setError(String(result.status));
        setDetails(null);
        setData(null);
        return;
      }
      if (id && isCompanyDetails(result.data) && result.data.company.id === id)
        setDetails(result.data);
      else if (
        !id &&
        record(result.data) &&
        Array.isArray(result.data.items) &&
        result.data.items.every(isCompany) &&
        typeof result.data.page === "number" &&
        typeof result.data.hasNext === "boolean"
      )
        setData({
          items: result.data.items,
          page: result.data.page,
          hasNext: result.data.hasNext,
        });
      else setError("unavailable");
    });
    return () => {
      current = false;
    };
  }, [request, id, readable, page, status, search.search, reload, readKey]);
  const mutate = useCallback(
    async (operation: Record<string, unknown>) => {
      if (lock.current) return false;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        const result = await request(operation);
        if (
          result.status !== "ready" ||
          !record(result.data) ||
          !isCompany(result.data.company)
        ) {
          setError(String(result.status));
          return false;
        }
        const updated = result.data.company;
        if (isCompany(updated) && id)
          setDetails((previous) =>
            previous ? { ...previous, company: updated } : previous,
          );
        if (["EMAIL", "MANUAL"].includes(String(result.data.delivery))) {
          setInvitation({
            delivery: String(result.data.delivery),
            ...(typeof result.data.activationUrl === "string"
              ? { url: result.data.activationUrl }
              : {}),
          });
          setCopied(false);
        }
        setReload((v) => v + 1);
        return true;
      } finally {
        setBusy(false);
        lock.current = false;
      }
    },
    [request, id],
  );
  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      input = new FormData(form);
    if (
      await mutate({
        action: "createCompany",
        ...basicCompanyInput(form),
        currency: input.get("currency"),
        adminName: input.get("adminName"),
        adminEmail: input.get("adminEmail"),
      })
    ) {
      form.reset();
      setCreate(false);
    }
  }
  async function transition(action: CompanyTransition, reason?: string) {
    if (!details) return;
    setNotice(null);
    if (
      await mutate({
        action: "transitionCompany",
        id,
        transition: action,
        revision: details.company.revision,
        ...(reason ? { reason } : {}),
      })
    ) {
      setConfirmAction(null);
      setNotice(action);
    }
  }
  const statusLabel = (value: string) =>
    c(...(companyStatuses[value] ?? [value, value]));
  return (
    <PlatformShell identity={identity}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold">
            {id
              ? c("Company details", "تفاصيل الشركة")
              : c("Companies", "الشركات")}
          </h1>
          {!id && writable && (
            <Button variant="primary" onClick={() => setCreate(true)}>
              {c("Create company", "إنشاء شركة")}
            </Button>
          )}
          {id && (
            <Link href="/platform/companies">
              {c("Back to companies", "العودة إلى الشركات")}
            </Link>
          )}
        </div>
        {error && (
          <div role="alert" className="rounded-xl border border-border p-4">
            <p>{c(...(companyErrors[error] ?? companyErrors.unavailable))}</p>
            <Button variant="outline" onClick={() => setReload((v) => v + 1)}>
              {c("Retry", "إعادة المحاولة")}
            </Button>
          </div>
        )}
        {!id && readable && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="company-search">
                {c("Search companies", "البحث عن الشركات")}
              </Label>
              <Input
                id="company-search"
                type="search"
                placeholder={c("Search by company name or phone", "\u0627\u0628\u062d\u062b \u0628\u0627\u0633\u0645 \u0627\u0644\u0634\u0631\u0643\u0629 \u0623\u0648 \u0627\u0644\u0647\u0627\u062a\u0641")}
                value={search.text}
                onChange={(e) => {
                  search.setText(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="company-status">{c("Status", "الحالة")}</Label>
              <Select
                id="company-status"
                className="h-10 w-full rounded-md border border-border bg-surface px-3"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">{c("All statuses", "جميع الحالات")}</option>
                {Object.keys(companyStatuses).map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}
        {loading && <p role="status">{c("Loading…", "جارٍ التحميل…")}</p>}
        {!id && data && (
          <section aria-busy={loading} className="space-y-4">
            <div className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full text-start text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="p-4 text-start">{c("Company", "الشركة")}</th>
                    <th className="p-4 text-start">{c("Status", "الحالة")}</th>
                    <th className="p-4 text-start">{c("Phone", "الهاتف")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((company) => (
                    <tr
                      key={company.id}
                      className="border-b border-border last:border-0"
                    >
                      <td className="p-4">
                        <Link
                          className="underline underline-offset-4"
                          href={`/platform/companies/${company.id}`}
                        >
                          {company.name}
                        </Link>
                      </td>
                      <td className="p-4"><StatusBadge value={company.status}>{statusLabel(company.status)}</StatusBadge></td>
                      <td className="p-4">
                        <bdi>{company.phone ?? "—"}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.items.length && (
                <EmptyState title={c("No companies found.", "لم يتم العثور على شركات.")} hint={c("Try a different company name or status.", "جرّب اسم شركة أو حالة أخرى.")} action={<Button onClick={() => { search.setText(""); setStatus(""); setPage(1); setReload(v => v + 1); }}>{c("Reset company filters", "إعادة ضبط فلاتر الشركات")}</Button>} />
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="outline"
                disabled={page === 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                {c("Previous", "السابق")}
              </Button>
              <span>
                {c("Page", "صفحة")} {data.page}
                <span className="block text-xs text-muted-foreground">{c("Total: ", "\u0627\u0644\u0625\u062c\u0645\u0627\u0644\u064a: ")}{total ?? "\u2014"}</span>
                {totalResult?.key === totalKey && totalResult.status !== "ready" && <span className="block text-xs text-danger-foreground">{c("Total unavailable.", "تعذّر حساب الإجمالي.")} <Button size="sm" variant="ghost" onClick={() => setReload(v => v + 1)}>{c("Retry company total", "إعادة حساب إجمالي الشركات")}</Button></span>}
              </span>
              <Button
                variant="outline"
                disabled={!data.hasNext || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                {c("Next", "التالي")}
              </Button>
            </div>
          </section>
        )}
        {details && readable && (
          <>
            <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
              <h2 className="text-lg font-semibold">{details.company.name}</h2>
              <p><StatusBadge value={details.company.status}>{statusLabel(details.company.status)}</StatusBadge></p>
              {details.company.rejectionReason && (
                <p>{details.company.rejectionReason}</p>
              )}
              <dl className="grid gap-4 sm:grid-cols-2">
                {[
                  [c("Phone", "الهاتف"), details.company.phone],
                  [c("Address", "العنوان"), details.company.address],
                  [c("Currency", "العملة"), details.company.currency],
                  [c("Plan", "الخطة"), details.company.plan],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd>{value || "—"}</dd>
                  </div>
                ))}
              </dl>
              {notice && (
                <p
                  role="status"
                  className="rounded-md border border-success-border bg-success-background p-3 text-sm"
                >
                  {c(...transitionCopy[notice].done)}
                </p>
              )}
              {writable && (
                <div className="flex flex-wrap gap-3">
                  {details.company.status === "PENDING" && (
                    <>
                      <Button
                        disabled={busy}
                        onClick={() => setConfirmAction("approve")}
                      >
                        {c("Approve company", "الموافقة على الشركة")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => setConfirmAction("reject")}
                      >
                        {c("Reject company", "رفض الشركة")}
                      </Button>
                    </>
                  )}
                  {details.company.status === "ACTIVE" && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmAction("suspend")}
                    >
                      {c("Suspend company", "إيقاف الشركة")}
                    </Button>
                  )}
                  {details.company.status === "SUSPENDED" && (
                    <Button
                      disabled={busy}
                      onClick={() => setConfirmAction("reactivate")}
                    >
                      {c("Reactivate company", "إعادة تفعيل الشركة")}
                    </Button>
                  )}
                </div>
              )}
            </section>
            <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
              <h2 className="text-lg font-semibold">
                {c("Company administrators", "مديرو الشركة")}
              </h2>
              {!details.admins.length && (
                <EmptyState title={c("No administrators found.", "لا يوجد مديرون.")} hint={c("Refresh the company to check administrator access.", "حدّث الشركة للتحقق من وصول المديرين.")} action={<Button onClick={() => setReload(v => v + 1)}>{c("Refresh company", "تحديث الشركة")}</Button>} />
              )}
              {details.admins.map((admin) => (
                <div key={admin.id}>
                  <p>
                    {admin.name}{" "}
                    {admin.id === details.primaryAdminId && (
                      <span>· {c("Primary admin", "المدير الأساسي")}</span>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    <bdi>{admin.email ?? "—"}</bdi> ·{" "}
                    {admin.active && admin.verified
                      ? c("Activated", "مفعّل")
                      : c("Awaiting activation", "بانتظار التفعيل")}
                  </p>
                  {writable &&
                    details.company.status === "ACTIVE" &&
                    admin.id === details.primaryAdminId &&
                    !admin.active &&
                    !admin.verified && (
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          mutate({ action: "reissueCompanyAdmin", id })
                        }
                      >
                        {c(
                          "Reissue admin invitation",
                          "إعادة إرسال دعوة المدير",
                        )}
                      </Button>
                    )}
                </div>
              ))}
            </section>
            <section className="space-y-3 rounded-xl border border-border bg-surface p-5">
              <h2 className="text-lg font-semibold">
                {c("Company access history", "سجل وصول الشركة")}
              </h2>
              {details.events.length ? (
                details.events.map((event) => (
                  <p key={event.id}>
                    {c(
                      ...(companyEvents[event.action] ?? [
                        "Company access updated",
                        "تحديث وصول الشركة",
                      ]),
                    )}{" "}
                    ·{" "}
                    {formatDateTime(event.createdAt, locale)}
                    {record(event.details) &&
                      typeof event.details.reason === "string" &&
                      event.details.reason && (
                        <span className="block text-sm text-muted-foreground">
                          {event.details.reason}
                        </span>
                      )}
                  </p>
                ))
              ) : (
                <EmptyState title={c("No events yet.", "لا توجد أحداث بعد.")} hint={c("Company access changes will appear here.", "ستظهر تغييرات وصول الشركة هنا.")} action={<Button onClick={() => setReload(v => v + 1)}>{c("Refresh company", "تحديث الشركة")}</Button>} />
              )}
            </section>
          </>
        )}
        {invitation && (
          <section
            role="status"
            className="space-y-3 rounded-xl border border-border bg-surface p-5"
          >
            <p>
              {invitation.delivery === "EMAIL"
                ? c(
                    "Activation invitation sent by email.",
                    "أُرسلت دعوة التفعيل بالبريد الإلكتروني.",
                  )
                : c(
                    "Email is unavailable. Share the activation link securely with the primary admin.",
                    "البريد غير متاح. شارك رابط التفعيل بأمان مع المدير الأساسي.",
                  )}
            </p>
            {invitation.url && (
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    if (invitation.url)
                      await navigator.clipboard.writeText(invitation.url);
                    setCopied(true);
                  } catch {
                    setError("unavailable");
                  }
                }}
              >
                {copied
                  ? c("Copied", "تم النسخ")
                  : c("Copy activation link", "نسخ رابط التفعيل")}
              </Button>
            )}
          </section>
        )}
        <CompanyDialog
          title={c("Create company", "إنشاء شركة")}
          description={c(
            "The primary administrator activates their account using an email invitation.",
            "يُفعّل المدير الأساسي حسابه عبر دعوة بالبريد الإلكتروني.",
          )}
          busy={busy}
          open={create}
          onOpenChange={(open) => {
            if (!busy) setCreate(open);
          }}
        >
          <form noValidate onSubmit={createCompany} className="space-y-4">
            <fieldset disabled={busy} className="space-y-4">
              <CompanyFields />
              <div className="space-y-2">
                <Label htmlFor="company-currency">
                  {c("Company currency", "عملة الشركة")}
                </Label>
                <Select
                  id="company-currency"
                  name="currency"
                  defaultValue="ILS"
                  className="h-10 w-full rounded-md border border-border bg-surface px-3"
                >
                  {["ILS", "USD", "EUR", "JOD"].map((currency) => (
                    <option key={currency}>{currency}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="primary-name">
                  {c("Primary admin name", "اسم المدير الأساسي")}
                </Label>
                <Input
                  id="primary-name"
                  name="adminName"
                  minLength={2}
                  maxLength={120}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="primary-email">
                  {c("Primary admin email", "بريد المدير الأساسي")}
                </Label>
                <Input
                  id="primary-email"
                  name="adminEmail"
                  type="email"
                  dir="ltr"
                  maxLength={254}
                  required
                />
              </div>
              <Button type="submit">
                {busy
                  ? c("Creating…", "جارٍ الإنشاء…")
                  : c("Create and send invitation", "إنشاء وإرسال الدعوة")}
              </Button>
            </fieldset>
            {error && (
              <p role="alert">
                {c(...(companyErrors[error] ?? companyErrors.unavailable))}
              </p>
            )}
          </form>
        </CompanyDialog>
        <CompanyDialog
          title={confirmAction ? c(...transitionCopy[confirmAction].title) : ""}
          description={
            confirmAction ? c(...transitionCopy[confirmAction].description) : ""
          }
          busy={busy}
          open={!!confirmAction}
          onOpenChange={(open) => {
            if (!open && !busy) setConfirmAction(null);
          }}
        >
          <form noValidate
            key={`${confirmAction}:${details?.company.revision}`}
            onSubmit={(event) => {
              event.preventDefault();
              if (!confirmAction) return;
              const needsReason =
                confirmAction === "reject" || confirmAction === "suspend";
              const reason = String(
                new FormData(event.currentTarget).get("reason") ?? "",
              ).trim();
              if (needsReason && !reason) return;
              void transition(confirmAction, needsReason ? reason : undefined);
            }}
            className="space-y-4"
          >
            {(confirmAction === "reject" || confirmAction === "suspend") && (
              <>
                <Label htmlFor="company-reason">{c("Reason", "السبب")}</Label>
                <Input
                  id="company-reason"
                  name="reason"
                  required
                  maxLength={500}
                  disabled={busy}
                />
              </>
            )}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={busy}>
                {confirmAction
                  ? c(...transitionCopy[confirmAction].confirm)
                  : ""}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
              >
                {c("Cancel", "إلغاء")}
              </Button>
            </div>
            {error && (
              <p role="alert">
                {c(...(companyErrors[error] ?? companyErrors.unavailable))}
              </p>
            )}
          </form>
        </CompanyDialog>
    </PlatformShell>
  );
}
