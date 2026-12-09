"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowUpRight, Building2, Check, CircleAlert, CircleCheck, Clock3, LoaderCircle, MailPlus, MailX, RefreshCw, ShieldCheck, ShieldUser, UserRoundCheck, X, Pause } from "lucide-react";
import { SessionGate } from "@/features/auth/session/session-gate";
import { useCompanyRequest } from "@/features/companies/company-client";
import { companyPlanName, isCompanyPage, type Company, type CompanyPage } from "@/features/companies/company-contract";
import { companyStatuses } from "@/features/companies/company-copy";
import { useLocale, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BUSINESS_TIME_ZONE, formatDate, formatDateTime } from "@/lib/date-time";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { NoAccess } from "@/components/shared/no-access";
import { isPlatformMe, type PlatformMe } from "./platform-contract";
import { PlatformShell } from "./platform-shell";
import { PlatformAnalyticsCharts } from "./platform-analytics-charts";
import { PlatformAttentionCard } from "./platform-attention-card";
import { isAuditPage } from "@/features/audit/audit-contract";
import { parsePlatformAnalytics, type PlatformAnalytics } from "./platform-analytics-contract";

type PanelData<T> = T | "error" | null;
type AccessEvent = { id: string; action: string; createdAt: string };

const metrics = [
  ["ALL", "Total companies", "إجمالي الشركات", Building2, "bg-primary-subtle text-brand-navy"],
  ["ACTIVE", "Active companies", "الشركات النشطة", Check, "bg-success-background text-success"],
  ["PENDING", "Pending approvals", "بانتظار الموافقة", Clock3, "bg-warning-background text-warning"],
  ["REJECTED", "Rejected companies", "الشركات المرفوضة", X, "bg-danger-background text-danger-foreground"],
  ["SUSPENDED", "Suspended companies", "الشركات الموقوفة", Pause, "bg-secondary text-muted-foreground"],
] as const;

const accessKinds = {
  PLATFORM_BOOTSTRAP_ISSUED: ["Initial admin invitation issued", "إصدار دعوة المسؤول الأول", ShieldUser, "bg-primary-subtle text-brand-navy"],
  PLATFORM_INVITATION_ISSUED: ["Invitation issued", "إصدار دعوة", MailPlus, "bg-primary-subtle text-brand-navy"],
  PLATFORM_INVITATION_ACCEPTED: ["Account activated", "تفعيل حساب", UserRoundCheck, "bg-success-background text-success"],
  PLATFORM_INVITATION_REVOKED: ["Invitation revoked", "إلغاء دعوة", MailX, "bg-danger-background text-danger-foreground"],
  PLATFORM_STAFF_CHANGED: ["Staff access changed", "تغيير صلاحيات موظف", ShieldCheck, "bg-primary-subtle text-brand-navy"],
} as const;
const accessEvents = new Map<string, (typeof accessKinds)[keyof typeof accessKinds]>(Object.entries(accessKinds));

const iconTile = "grid size-8 shrink-0 place-items-center rounded-md";
const sectionTitle = "text-lg font-semibold leading-7 text-brand-navy rtl:leading-8";
const companyLink = "inline-flex min-h-10 min-w-0 items-center gap-2 rounded-sm font-semibold text-brand-navy underline-offset-4 hover:underline";


function PanelMessage({ kind, children }: { kind: "loading" | "error" | "empty"; children: string }) {
  const Icon = kind === "loading" ? LoaderCircle : kind === "error" ? CircleAlert : null;
  return (
    <p
      role={kind === "error" ? "alert" : kind === "loading" ? "status" : undefined}
      aria-busy={kind === "loading" || undefined}
      className={cn("flex items-center gap-2 py-2 text-sm leading-6", kind === "error" ? "text-danger-foreground" : "text-muted-foreground")}
    >
      {Icon && <Icon aria-hidden="true" className={cn("size-4 shrink-0", kind === "loading" && "motion-safe:animate-spin")} />}
      {children}
    </p>
  );
}

function CompanyIdentity({ company }: { company: Company }) {
  const initials = company.name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  return (
    <Link href={`/platform/companies/${company.id}`} className={companyLink}>
      <span aria-hidden="true" className={cn(iconTile, "bg-primary-subtle text-sm text-brand-navy")}>{initials || <Building2 className="size-4" />}</span>
      <bdi className="wrap-anywhere">{company.name}</bdi>
      <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />
    </Link>
  );
}

function RecentCompanies({ items, locale, title }: { items: Company[]; locale: Locale; title: string }) {
  const ar = locale === "ar";
  const labels = ar ? ["الشركة", "الباقة", "الحالة", "تاريخ التسجيل"] : ["Company", "Plan", "Status", "Registration date"];
  const rows = items.map(company => ({
    company,
    plan: companyPlanName(company.platformPlan, locale) ?? (ar ? "بلا باقة" : "Unassigned"),
    status: <StatusBadge value={company.status} className="text-sm leading-5">{companyStatuses[company.status]?.[ar ? 1 : 0] ?? (ar ? "غير معروف" : "Unknown")}</StatusBadge>,
    date: <time dir="ltr" dateTime={company.createdAt} className="whitespace-nowrap">{formatDate(company.createdAt, locale, BUSINESS_TIME_ZONE)}</time>,
  }));

  return (
    <>
      <div className="hidden sm:block [&>[role=region]]:rounded-t-none [&>[role=region]]:border-0">
        <Table aria-label={title}>
          <thead className="border-b border-border"><tr>
            {labels.map(label => <TableHead className="px-4 text-sm leading-6 first:ps-5 last:pe-5" key={label}>{label}</TableHead>)}
          </tr></thead>
          <tbody className="[&_tr:first-child_td]:border-t-0">
            {rows.map(({ company, plan, status, date }) => (
              <tr key={company.id} className="hover:bg-muted focus-within:bg-primary-subtle">
                <TableCell className="max-w-72 py-2 ps-5"><CompanyIdentity company={company} /></TableCell>
                <TableCell className="max-w-48 py-2 wrap-anywhere text-muted-foreground">{plan}</TableCell>
                <TableCell className="py-2">{status}</TableCell>
                <TableCell className="py-2 pe-5 text-muted-foreground">{date}</TableCell>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <ul aria-label={title} className="divide-y divide-border sm:hidden">
        {rows.map(({ company, plan, status, date }) => (
          <li key={company.id} className="px-4 py-3 focus-within:bg-primary-subtle">
            <CompanyIdentity company={company} />
            <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm leading-6">
              <div className="flex min-w-0 flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{labels[1]}</dt><dd className="min-w-0 wrap-anywhere font-medium">{plan}</dd>
              </div>
              <div>
                <dt className="sr-only">{labels[2]}</dt><dd>{status}</dd>
              </div>
              <div className="col-span-2 flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{labels[3]}</dt><dd>{date}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PlatformOverviewPage() {
  return <SessionGate loginPath="/platform/login">{user => user.role === "PLATFORM_ADMIN" ? <Overview key={user.id} /> : <NoAccess />}</SessionGate>;
}

function Overview() {
  const { locale } = useLocale();
  const c = (en: string, ar: string) => locale === "ar" ? ar : en;
  const request = useCompanyRequest(true);
  const [identity, setIdentity] = useState<PlatformMe | null>(null);
  const [companies, setCompanies] = useState<PanelData<CompanyPage>>(null);
  const [pending, setPending] = useState<PanelData<Pick<CompanyPage, "items" | "total">>>(null);
  const [activity, setActivity] = useState<PanelData<AccessEvent[]>>(null);
  const [analytics, setAnalytics] = useState<PanelData<PlatformAnalytics>>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const identityResult = await request({ action: "me" });
      if (cancelled) return;
      if (identityResult.status === "ready" && isPlatformMe(identityResult.data)) setIdentity(identityResult.data);
      const response = await request({ action: "companies", status: "", search: "", page: 1, pageSize: 6 });
      if (cancelled) return;
      const summary = response.status === "ready" && isCompanyPage(response.data) ? response.data : "error";
      setCompanies(summary);

      async function loadPending() {
        if (summary !== "error" && summary.counts.PENDING === 0) {
          setPending({ items: [], total: 0 });
          return;
        }
        const result = await request({ action: "companies", status: "PENDING", search: "", page: 1, pageSize: 3 });
        if (!cancelled) setPending(result.status === "ready" && isCompanyPage(result.data) ? result.data : "error");
      }
      const pendingRead = loadPending();
      // OD-80: the latest team access entries from the platform audit log (typed; no raw ids).
      const auditRead = request({ action: "audit", type: "TEAM", pageSize: 5 }).then(result => {
        if (cancelled) return;
        setActivity(result.status === "ready" && isAuditPage(result.data)
          ? result.data.items.map((entry, index) => ({ id: String(index), action: entry.action, createdAt: entry.at }))
          : "error");
      });
      const analyticsRead = request({ action: "overviewAnalytics" }).then(result => {
        if (!cancelled) setAnalytics((result.status === "ready" && parsePlatformAnalytics(result.data)) || "error");
      });
      await Promise.all([pendingRead, auditRead, analyticsRead]);
    }
    void load();
    return () => { cancelled = true; };
  }, [request, reload]);

  const busy = companies === null || pending === null || activity === null || analytics === null;
  const counts = companies && companies !== "error" ? companies.counts : null;
  const pendingCount = pending && pending !== "error" ? pending.total : null;
  const attentionTitle = c("Needs your attention", "تحتاج إلى انتباهك");
  const recentTitle = c("Recent companies", "أحدث الشركات");

  function refresh() {
    setCompanies(null);
    setPending(null);
    setActivity(null);
    setAnalytics(null);
    setReload(value => value + 1);
  }

  return (
    <PlatformShell identity={identity}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-9 text-brand-navy sm:text-3xl sm:leading-10 rtl:leading-10 sm:rtl:leading-12">
            {c("Platform overview", "نظرة عامة على المنصة")}
          </h1>
          <p className="mt-1 text-base leading-6 text-muted-foreground rtl:leading-7">
            {c("Monitor company registrations, access status and team activity.", "تابع تسجيل الشركات وحالة وصولها ونشاط فريق المنصة.")}
          </p>
        </div>
        <Button variant="outline" aria-disabled={busy} aria-busy={busy} onClick={() => { if (!busy) refresh(); }}>
          <RefreshCw aria-hidden="true" className={cn(busy && "motion-safe:animate-spin")} />
          {c("Refresh overview", "تحديث النظرة العامة")}
        </Button>
      </div>

      <section aria-label={c("Company totals", "إجماليات الشركات")} className="rounded-xl border border-border bg-surface">
        {counts ? (
          <div className="grid auto-rows-fr md:grid-cols-5">
            {metrics.map(([key, en, ar, Icon, tone]) => (
              <section key={key} aria-label={c(en, ar)} className="grid min-w-0 grid-cols-[auto_1fr_auto] items-center gap-3 border-t border-border px-4 py-3 first:border-t-0 md:grid-cols-[auto_1fr] md:grid-rows-[1fr_auto] md:gap-y-4 md:border-s md:border-t-0 md:p-4 md:first:border-s-0 xl:p-5">
                <span className={cn(iconTile, tone)}><Icon aria-hidden="true" className="size-4" /></span>
                <span className="text-sm font-medium leading-5 text-muted-foreground xl:text-base rtl:leading-6">{c(en, ar)}</span>
                <p className="text-end text-3xl font-semibold leading-9 text-brand-navy tabular-nums md:col-span-2 md:text-start"><bdi>{counts[key].toLocaleString("en")}</bdi></p>
              </section>
            ))}
          </div>
        ) : (
          <div className="px-4 py-2">
            <PanelMessage kind={companies === "error" ? "error" : "loading"}>
              {companies === "error" ? c("Company totals could not be loaded", "تعذّر تحميل إجماليات الشركات") : c("Loading company totals…", "جارٍ تحميل إجماليات الشركات…")}
            </PanelMessage>
          </div>
        )}
      </section>

      <Card aria-labelledby="attention-title" className="p-0 sm:p-0">
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-5">
          <span className={cn(iconTile, pendingCount === 0 ? "bg-success-background text-success" : "bg-warning-background text-warning")}>
            {pendingCount === 0 ? <CircleCheck aria-hidden="true" className="size-4" /> : <Clock3 aria-hidden="true" className="size-4" />}
          </span>
          <h2 id="attention-title" className={cn(sectionTitle, "min-w-0", pendingCount === 0 && "sr-only")}>
            {attentionTitle}{pendingCount ? <> (<bdi className="tabular-nums">{pendingCount.toLocaleString("en")}</bdi>)</> : null}
          </h2>
          {pendingCount === 0 && <p className="text-sm font-medium leading-6 text-foreground">{c("No pending approvals", "لا توجد طلبات بانتظار الموافقة")}</p>}
          {!!pendingCount && (
            <Button variant="ghost" asChild className="ms-auto">
              <Link href="/platform/companies?status=PENDING">{c("View pending companies", "عرض الشركات المعلّقة")}</Link>
            </Button>
          )}
        </div>
        {pending === "error" || pending === null ? (
          <div className="px-4 pb-2 sm:px-5">
            <PanelMessage kind={pending === "error" ? "error" : "loading"}>
              {pending === "error" ? c("Pending approvals could not be loaded", "تعذّر تحميل طلبات الموافقة") : c("Loading pending approvals…", "جارٍ تحميل طلبات الموافقة…")}
            </PanelMessage>
          </div>
        ) : pending.items.length ? (
          <ul className="divide-y divide-border border-t border-border px-4 sm:px-5">
            {pending.items.map(company => (
              <li key={company.id} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                <bdi className="min-w-0 wrap-anywhere text-sm font-medium leading-6">{company.name}</bdi>
                <Link className={companyLink} href={`/platform/companies/${company.id}`} aria-label={c(`Review company ${company.name}`, `مراجعة الشركة ${company.name}`)}>
                  {c("Review company", "مراجعة الشركة")}
                  <ArrowUpRight aria-hidden="true" className="size-4 text-muted-foreground rtl:-scale-x-100" />
                </Link>
              </li>
            ))}
          </ul>
        ) : pending.total ? (
          <div className="px-4 pb-2 sm:px-5"><PanelMessage kind="error">{c("Pending approvals could not be loaded", "تعذّر تحميل طلبات الموافقة")}</PanelMessage></div>
        ) : null}
      </Card>

      <PlatformAttentionCard reload={reload} />

      <PlatformAnalyticsCharts analytics={analytics} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card aria-labelledby="platform-recent-companies-title" className="p-0 sm:p-0">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 border-b border-border px-4 py-2 sm:px-5">
            <h2 id="platform-recent-companies-title" className={sectionTitle}>{recentTitle}</h2>
            <Button variant="ghost" asChild className="px-2">
              <Link href="/platform/companies">{c("View all companies", "عرض جميع الشركات")}<ArrowUpRight aria-hidden="true" className="rtl:-scale-x-100" /></Link>
            </Button>
          </div>
          {companies && companies !== "error" && companies.items.length ? (
            <RecentCompanies items={companies.items} locale={locale} title={recentTitle} />
          ) : (
            <div className="px-4 py-2 sm:px-5">
              {companies === "error" || companies?.total ? <PanelMessage kind="error">{c("Recent companies could not be loaded", "تعذّر تحميل أحدث الشركات")}</PanelMessage>
                : companies === null ? <PanelMessage kind="loading">{c("Loading recent companies…", "جارٍ تحميل أحدث الشركات…")}</PanelMessage>
                : <PanelMessage kind="empty">{c("No companies registered yet", "لا توجد شركات مسجّلة بعد")}</PanelMessage>}
            </div>
          )}
        </Card>

        <Card aria-labelledby="platform-activity-title" className="p-0 sm:p-0">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 border-b border-border px-4 py-2 sm:px-5">
            <h2 id="platform-activity-title" className={sectionTitle}>{c("Recent team access", "أحدث تغييرات وصول الفريق")}</h2>
            <Button variant="ghost" asChild className="px-2">
              <Link href="/platform/team">{c("View team", "عرض الفريق")}<ArrowUpRight aria-hidden="true" className="rtl:-scale-x-100" /></Link>
            </Button>
          </div>
          {activity === "error" || activity === null || !activity.length ? (
            <div className="px-4 py-2 sm:px-5">
              {activity === "error" ? <PanelMessage kind="error">{c("Team access changes could not be loaded", "تعذّر تحميل تغييرات وصول الفريق")}</PanelMessage>
                : activity === null ? <PanelMessage kind="loading">{c("Loading team access changes…", "جارٍ تحميل تغييرات وصول الفريق…")}</PanelMessage>
                : <PanelMessage kind="empty">{c("No team access changes yet", "لا توجد تغييرات وصول للفريق بعد")}</PanelMessage>}
            </div>
          ) : (
            <ul className="divide-y divide-border px-4 sm:px-5">
              {activity.map(event => {
                const [en, ar, Icon, tone] = accessEvents.get(event.action) ?? ["Team access event", "حدث وصول للفريق", Activity, "bg-secondary text-muted-foreground"];
                return (
                  <li key={event.id} className="flex items-center gap-3 py-3 text-sm leading-6">
                    <span className={cn(iconTile, tone)}><Icon aria-hidden="true" className="size-4" /></span>
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{c(en, ar)}</p>
                      <time dir="ltr" dateTime={event.createdAt} className="inline-block tabular-nums text-muted-foreground">{formatDateTime(event.createdAt, locale, BUSINESS_TIME_ZONE)}</time>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </PlatformShell>
  );
}
