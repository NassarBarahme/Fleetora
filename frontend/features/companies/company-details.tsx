"use client";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryCard } from "@/components/ui/summary-card";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { Toast } from "@/components/ui/toast";
import { UsageMeter, usageTone } from "@/components/ui/usage-meter";
import { CompanySubscription } from "@/features/plans/company-subscription";
import { PlatformShell } from "@/features/platform/platform-shell";
import { record } from "@/features/platform/platform-contract";
import { formatDate, formatDateTime, formatRelativeAge } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { formatPhoneDisplay } from "@/lib/phone";
import { companyActions, type CompanyAction } from "./company-actions";
import { useCompanyRequest } from "./company-client";
import { CompanyTimeline } from "./company-timeline";
import { companyPlanName, isCompany, isCompanyDetails, isCompanyUsage, type CompanyDetails, type CompanyUsage, type UsageItem } from "./company-contract";
import { companyErrors, companyStatuses, subscriptionPhases } from "./company-copy";
import { adminInvitationActions, adminInvitationCopy } from "./admin-invitation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TransitionDialog, transitionCopy, usePlatformIdentity, type CompanyTransition } from "./company-transitions";

type Copy = [string, string];
const TABS = ["overview", "usage", "subscription", "history"] as const;
type DetailsTab = (typeof TABS)[number];
const isTab = (value: unknown): value is DetailsTab => TABS.some((tab) => tab === value);
const tabCopy: Record<DetailsTab, Copy> = {
  overview: ["Overview", "نظرة عامة"], usage: ["Usage", "الاستخدام"], subscription: ["Subscription", "الاشتراك"], history: ["History", "السجل"],
};
const usageCopy: Record<UsageItem["key"], Copy> = {
  drivers: ["Active drivers", "السائقون النشطون"], staffUsers: ["Staff users", "مستخدمو الفريق"],
  merchants: ["Merchants", "التجار"], parcelsThisMonth: ["Parcels this month", "طرود هذا الشهر"],
};
const levelCopy: Record<UsageItem["level"], Copy> = {
  OK: ["Within limit", "ضمن الحد"], NEAR: ["Near limit", "قريب من الحد"], AT_LIMIT: ["At or over limit", "وصل إلى الحد أو تجاوزه"], UNLIMITED: ["Unlimited", "بلا حدود"],
};
const actionCopy: Record<CompanyAction, Copy> = {
  approve: ["Approve company", "الموافقة على الشركة"], reject: ["Reject company", "رفض الشركة"], suspend: ["Suspend company", "إيقاف الشركة"],
  reactivate: ["Reactivate company", "إعادة تفعيل الشركة"], changePlan: ["Change plan", "تغيير الباقة"],
};
const SEVERITY: Record<UsageItem["level"], number> = { AT_LIMIT: 3, NEAR: 2, OK: 1, UNLIMITED: 0 };

/** OD-74: platform company details with header, key facts and tabbed sections (SUPER_ADMIN only, OD-55). */
export function CompanyDetailsPage({ id }: { id: string }) {
  const { locale } = useLocale(), ar = locale === "ar", c = (en: string, arabic: string) => (ar ? arabic : en), pick = ([en, arabic]: Copy) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const { identity, error: identityError } = usePlatformIdentity(request);
  const params = useSearchParams();
  const rawTab = params.get("tab");
  const tab: DetailsTab = isTab(rawTab) ? rawTab : "overview";
  const ready = identity !== null;
  const [reload, setReload] = useState(0);
  const [now] = useState(() => Date.now());
  const [details, setDetails] = useState<{ key: number; value: CompanyDetails | null; error: string } | null>(null);
  const [usage, setUsage] = useState<{ key: number; value: CompanyUsage | null; error: string } | null>(null);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void request({ action: "company", id }).then((result) => {
      if (!active) return;
      if (result.status === "ready" && isCompanyDetails(result.data) && result.data.company.id === id) setDetails({ key: reload, value: result.data, error: "" });
      else setDetails({ key: reload, value: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    void request({ action: "companyUsage", id }).then((result) => {
      if (!active) return;
      if (result.status === "ready" && isCompanyUsage(result.data)) setUsage({ key: reload, value: result.data, error: "" });
      else setUsage({ key: reload, value: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { active = false; };
  }, [ready, request, id, reload]);
  const company = details?.value?.company ?? null;

  const choose = (next: DetailsTab) => {
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab"); else url.searchParams.set("tab", next);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  const [planRequest, setPlanRequest] = useState(0);
  const [confirm, setConfirm] = useState<CompanyTransition | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [toast, setToast] = useState<CompanyTransition | null>(null);
  // Resend and revoke of the administrator invitation: the link is only ever emailed, never shown here.
  const [invitationNotice, setInvitationNotice] = useState<"resent" | "failed" | "revoked" | null>(null), [revoking, setRevoking] = useState(false);
  const lock = useRef(false);
  const mutate = useCallback(async (operation: Record<string, unknown>) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(""); setInvitationNotice(null);
    try {
      const result = await request(operation);
      if (result.status !== "ready" || !record(result.data) || !isCompany(result.data.company)) { setError(String(result.status)); return false; }
      if (operation.action === "reissueCompanyAdmin") setInvitationNotice(result.data.delivery === "EMAIL" ? "resent" : "failed");
      if (operation.action === "revokeCompanyAdminInvitation") setInvitationNotice("revoked");
      setReload((value) => value + 1);
      return true;
    } finally { setBusy(false); lock.current = false; }
  }, [request]);
  const run = (action: CompanyAction) => {
    setToast(null);
    if (action === "changePlan") { choose("subscription"); setPlanRequest((value) => value + 1); return; }
    setError(""); setConfirm(action);
  };
  const transition = async (action: CompanyTransition, reason?: string) => {
    if (!company) return;
    if (await mutate({ action: "transitionCompany", id, transition: action, revision: company.revision, ...(reason ? { reason } : {}) })) { setConfirm(null); setToast(action); }
  };
  const statusLabel = (value: string) => c(...(companyStatuses[value] ?? [value, value]));
  const actions = company ? companyActions(company.status) : { primary: null, menu: [] };
  const primary = actions.primary;
  const plan = company?.platformPlan ? `${companyPlanName(company.platformPlan, locale)} · ${c("Version", "الإصدار")} ${company.platformPlan.version}` : "—";
  const history = details?.value?.statusHistory ?? [];
  const worst = usage?.value?.items.reduce<UsageItem | null>((best, item) => (!best || SEVERITY[item.level] > SEVERITY[best.level] ? item : best), null) ?? null;
  const admin = details?.value ? details.value.admins.find((item) => item.id === details.value?.primaryAdminId) ?? null : null;
  const hq = details?.value?.headquarters ?? null;
  const invitation = details?.value?.adminInvitation ?? { state: "NONE" as const, expiresAt: null };
  const invitationActions = admin && company ? adminInvitationActions(invitation.state, company.status, admin) : { resend: false, revoke: false };

  return (
    <PlatformShell identity={identity}>
      <Breadcrumb label={c("Breadcrumb", "مسار التنقل")} items={[{ label: c("Companies", "الشركات"), href: "/platform/companies" }, { label: company?.name ?? c("Company details", "تفاصيل الشركة") }]} />
      {identityError && <ErrorState title={c(...(companyErrors[identityError] ?? companyErrors.unavailable))} />}
      {ready && !details && <LoadingState>{c("Loading company…", "جارٍ تحميل الشركة…")}</LoadingState>}
      {details?.error && <ErrorState title={c("Company could not be loaded", "تعذّر تحميل الشركة")} hint={c(...(companyErrors[details.error] ?? companyErrors.unavailable))}
        action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />}
      {company && details?.value && <>
        <section aria-label={c("Company summary", "ملخص الشركة")} className="mb-6 flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <h1 className="break-words text-2xl font-semibold leading-8 text-brand-navy">{company.name}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <StatusBadge value={company.status}>{statusLabel(company.status)}</StatusBadge>
              {company.subscriptionPhase && company.subscriptionPhase !== "ACTIVE" &&
                <StatusBadge value={company.subscriptionPhase}>{c(...subscriptionPhases[company.subscriptionPhase])}</StatusBadge>}
              <span>{plan}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 max-sm:[&>*:first-child]:flex-1">
            {primary && <Button variant="primary" disabled={busy} onClick={() => run(primary)}>{pick(actionCopy[primary])}</Button>}
            {actions.menu.length > 0 && <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-10 min-w-10" disabled={busy} aria-label={c(`More actions for ${company.name}`, `إجراءات أخرى لـ ${company.name}`)}><MoreHorizontal aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions.menu.map((action) => <DropdownMenuItem key={action} onSelect={() => run(action)}
                  className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary">{pick(actionCopy[action])}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
        </section>
        <div aria-live="polite">{toast && <div className="mb-4"><Toast onDismiss={() => setToast(null)} dismissLabel={c("Dismiss", "إغلاق")}>{pick(transitionCopy[toast].done)}</Toast></div>}</div>
        <div aria-live="polite">{invitationNotice && <div className="mb-4"><Toast tone={invitationNotice === "failed" ? "danger" : "success"} onDismiss={() => setInvitationNotice(null)} dismissLabel={c("Dismiss", "إغلاق")}>{pick(adminInvitationCopy[invitationNotice])}</Toast></div>}</div>
        <section aria-label={c("Key facts", "معلومات أساسية")} className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label={c("Status", "الحالة")} value={statusLabel(company.status)}
            detail={history[0] ? <>{c("Since", "منذ")} <bdi>{formatDate(history[0].at, locale)}</bdi></> : undefined} />
          <SummaryCard label={c("Plan", "الباقة")} value={company.platformPlan ? companyPlanName(company.platformPlan, locale) : "—"}
            detail={company.platformPlan ? <>{c("Version", "الإصدار")} <bdi className="tabular-nums">{company.platformPlan.version}</bdi></> : undefined} />
          <SummaryCard label={c("Usage", "الاستخدام")}
            value={worst && worst.level !== "UNLIMITED" && worst.level !== "OK"
              ? <>{pick(usageCopy[worst.key])} <bdi dir="ltr" className="tabular-nums">{worst.used} / {worst.limit}</bdi></>
              : usage?.value ? c("Within limits", "ضمن الحدود") : usage?.error ? c("Unavailable", "غير متاح") : "…"}
            detail={worst && (worst.level === "NEAR" || worst.level === "AT_LIMIT") ? pick(levelCopy[worst.level]) : undefined}
            tone={worst && (worst.level === "NEAR" || worst.level === "AT_LIMIT") ? usageTone(worst.level) : undefined} />
          <SummaryCard label={c("Registered", "تاريخ التسجيل")} value={<bdi>{formatDate(company.createdAt ?? "", locale)}</bdi>}
            detail={company.createdAt ? formatRelativeAge(company.createdAt, now, locale) : undefined} />
        </section>
        <Tabs value={tab} onValueChange={(value) => { if (isTab(value)) choose(value); }}>
          <TabList aria-label={c("Company sections", "أقسام الشركة")} className="mb-4 grid min-w-0 grid-cols-2 border-b sm:flex sm:gap-1">
            {TABS.map((item) => <Tab key={item} value={item}>{pick(tabCopy[item])}</Tab>)}
          </TabList>
          <TabPanel value="overview" className="grid gap-4 lg:grid-cols-2">
            <Card aria-labelledby="company-profile-title" className="space-y-4">
              <h2 id="company-profile-title" className="text-lg font-semibold text-brand-navy">{c("Profile", "بيانات الشركة")}</h2>
              {company.rejectionReason && <p className="rounded-md border border-danger-border bg-danger-background p-3 text-sm">{c("Rejection reason", "سبب الرفض")}: {company.rejectionReason}</p>}
              <dl className="grid gap-4 sm:grid-cols-2">
                {([
                  [c("City", "المدينة"), hq?.locality ?? null],
                  [c("Headquarters", "المقر الرئيسي"), hq ? [hq.street, hq.landmark].filter(Boolean).join(" · ") || null : null],
                  [c("Address", "العنوان"), company.address],
                  [c("Phone", "الهاتف"), company.phone ? <bdi key="phone" dir="ltr" className="tabular-nums">{formatPhoneDisplay(company.phone)}</bdi> : null],
                  [c("Currency", "العملة"), company.currency],
                  [c("Plan", "الباقة"), companyPlanName(company.platformPlan, locale)],
                  [c("Registered", "تاريخ التسجيل"), company.createdAt ? <bdi key="registered">{formatDate(company.createdAt, locale)}</bdi> : null],
                ] as const).map(([label, value]) => <div key={String(label)} className="min-w-0">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value || "—"}</dd>
                </div>)}
              </dl>
            </Card>
            <Card aria-labelledby="company-admin-title" className="space-y-3">
              <h2 id="company-admin-title" className="text-lg font-semibold text-brand-navy">{c("Primary admin", "المدير الأساسي")}</h2>
              {admin ? <>
                <p className="font-medium">{admin.name}</p>
                <p className="text-sm"><bdi dir="ltr">{admin.email ?? "—"}</bdi></p>
                <p className="text-sm text-muted-foreground">{admin.active && admin.verified ? c("Activated", "مفعّل") : (invitation.state === "NONE" ? c("Awaiting activation", "بانتظار التفعيل") : pick(adminInvitationCopy.state[invitation.state]))}
                  {invitation.expiresAt && <> · {pick(adminInvitationCopy.expires)} <bdi>{formatDateTime(invitation.expiresAt, locale)}</bdi></>}</p>
                {(invitationActions.resend || invitationActions.revoke) && <div className="flex flex-wrap gap-3">
                  {invitationActions.resend && <Button variant="outline" disabled={busy} onClick={() => void mutate({ action: "reissueCompanyAdmin", id })}>{pick(adminInvitationCopy.resend)}</Button>}
                  {invitationActions.revoke && <Button variant="outline" disabled={busy} onClick={() => setRevoking(true)}>{pick(adminInvitationCopy.revoke)}</Button>}
                </div>}
              </> : <p className="text-sm text-muted-foreground">{c("No primary admin is linked yet.", "لا يوجد مدير أساسي مرتبط بعد.")}</p>}
              {error && !confirm && <p role="alert" className="text-sm text-danger-foreground">{c(...(companyErrors[error] ?? companyErrors.unavailable))}</p>}
            </Card>
          </TabPanel>
          <TabPanel value="usage">
            <UsagePanel usage={usage?.value ?? null} error={usage?.error ?? ""} loading={!usage} retry={() => setReload((value) => value + 1)} />
          </TabPanel>
          <TabPanel value="subscription">
            <CompanySubscription companyId={id} companyName={company.name} planRequest={planRequest} />
          </TabPanel>
          <TabPanel value="history">
            <CompanyTimeline companyId={id} statusHistory={history} />
          </TabPanel>
        </Tabs>
        <ConfirmDialog open={revoking} pending={busy} title={pick(adminInvitationCopy.revokeTitle)} confirmLabel={pick(adminInvitationCopy.revoke)} cancelLabel={c("Cancel", "إلغاء")}
          onClose={() => { if (!busy) setRevoking(false); }}
          onConfirm={() => void mutate({ action: "revokeCompanyAdminInvitation", id }).then(() => setRevoking(false))}>
          {pick(adminInvitationCopy.revokeBody)}
        </ConfirmDialog>
        <TransitionDialog action={confirm} busy={busy} error={error} revision={company.revision} companyName={company.name} onCancel={() => { if (!busy) setConfirm(null); }} onConfirm={(action, reason) => void transition(action, reason)} />
      </>}
    </PlatformShell>
  );
}

/** OD-69..OD-73: aggregate counts against effective limits; text always shown (never colour alone). */
function UsagePanel({ usage, error, loading, retry }: { usage: CompanyUsage | null; error: string; loading: boolean; retry: () => void }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en), pick = ([en, ar]: Copy) => (locale === "ar" ? ar : en);
  if (loading) return <LoadingState>{c("Loading usage…", "جارٍ تحميل الاستخدام…")}</LoadingState>;
  if (!usage) return <ErrorState title={c("Usage could not be loaded", "تعذّر تحميل الاستخدام")} hint={c(...(companyErrors[error] ?? companyErrors.unavailable))}
    action={<Button onClick={retry}>{c("Retry", "إعادة المحاولة")}</Button>} />;
  const [year, month] = usage.month.month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const from = `${usage.month.month}-01`, to = `${usage.month.month}-${String(lastDay).padStart(2, "0")}`;
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{c("Counts only, against the effective limits (plan and exceptions). This month:", "أعداد فقط مقابل الحدود الفعلية (الباقة والاستثناءات). هذا الشهر:")} <bdi>{formatDate(from, locale)} – {formatDate(to, locale)}</bdi></p>
    <div className="grid gap-4 sm:grid-cols-2">
      {usage.items.map((item) => <UsageMeter key={item.key} label={pick(usageCopy[item.key])} used={item.used} limit={item.limit} level={item.level}
        statusText={pick(levelCopy[item.level])} unlimitedText={c("Unlimited", "بلا حدود")} />)}
    </div>
  </div>;
}
