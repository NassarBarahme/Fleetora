"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { SessionGate } from "@/features/auth/session/session-gate";
import { useCompanyRequest } from "@/features/companies/company-client";
import { readCompanyList } from "@/features/companies/company-list";
import type { Company } from "@/features/companies/company-contract";
import { companyStatuses } from "@/features/companies/company-copy";
import { useLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { NoAccess } from "@/components/shared/no-access";
import { isPlatformMe, type PlatformMe } from "./platform-contract";
import { PlatformShell } from "./platform-shell";

export function PlatformOverviewPage() {
  return <SessionGate loginPath="/platform/login">{user => user.role === "PLATFORM_ADMIN" ? <Overview key={user.id} /> : <NoAccess />}</SessionGate>;
}
function Overview() {
  const { locale } = useLocale();
  const c = (en: string, ar: string) => locale === "ar" ? ar : en;
  const request = useCompanyRequest(true);
  const [identity, setIdentity] = useState<PlatformMe | null>(null);
  const [data, setData] = useState<{ counts: Record<string, number>; pending: Company[] } | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setData(null); setError("");
      const me = await request({ action: "me" });
      if (cancelled) return;
      if (me.status !== "ready" || !isPlatformMe(me.data)) { setError("unavailable"); return; }
      setIdentity(me.data);
      if (me.data.role === "BILLING") return;
      const statuses = ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"];
      const counts: Record<string, number> = {};
      let pending: Company[] = [];
      for (const status of statuses) {
        const result = await readCompanyList(request, { status, search: "" }, () => cancelled);
        if (cancelled) return;
        if (result.status !== "ready" || result.total === null) { setError(result.status); return; }
        counts[status] = result.total;
        if (status === "PENDING") pending = result.items.slice(0, 25);
      }
      setData({ counts, pending });
    }
    void load();
    return () => { cancelled = true; };
  }, [request, reload]);
  const refresh = <Button onClick={() => setReload(value => value + 1)}>{c("Refresh companies", "تحديث الشركات")}</Button>;
  return <PlatformShell identity={identity}>
    <PageHeader as="h1" title={c("Platform overview", "نظرة عامة على المنصة")} hint={c("Company registration and access status only.", "حالة تسجيل الشركات والوصول فقط.")} />
    {error ? <ErrorState title={c("Companies could not be loaded", "تعذّر تحميل الشركات")} hint={c("Check your connection and refresh companies.", "تحقق من الاتصال ثم حدّث الشركات.")} action={refresh} />
      : identity?.role === "BILLING" ? <EmptyState title={c("Company overview requires company access", "عرض الشركات يتطلب صلاحية الشركات")} hint={c("Your billing role does not grant access to the company directory.", "دور الفوترة لا يمنح الوصول إلى دليل الشركات.")} action={<Button asChild><Link href="/platform/team">{c("View platform team", "عرض فريق المنصة")}</Link></Button>} />
      : !data ? <LoadingState>{c("Loading companies...", "جارٍ تحميل الشركات...")}</LoadingState> : <>
        <section aria-labelledby="attention-title" className="space-y-4">
          <h2 id="attention-title" className="text-lg font-semibold">{c("Needs your attention", "تحتاج إلى انتباهك")} <span className="tabular-nums">({data.counts.PENDING})</span></h2>
          {data.pending.length ? <Card><ul className="divide-y divide-border">{data.pending.map(company => <li key={company.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="min-w-0 break-words font-medium">{company.name}</span><Button asChild variant="outline"><Link href={`/platform/companies/${company.id}`}>{c("Review company", "مراجعة الشركة")}</Link></Button></li>)}</ul><Button asChild variant="ghost"><Link href="/platform/companies?status=PENDING">{c("View pending companies", "عرض الشركات المعلّقة")}</Link></Button></Card>
            : <EmptyState title={c("No pending companies", "لا توجد شركات معلّقة")} hint={c("New company registrations will appear here for review.", "ستظهر طلبات تسجيل الشركات الجديدة هنا للمراجعة.")} action={refresh} />}
        </section>
        <section aria-label={c("Companies by status", "الشركات حسب الحالة")} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Object.entries(data.counts).map(([status, count]) => <Card key={status}><StatusBadge value={status}>{companyStatuses[status]?.[locale === "ar" ? 1 : 0] ?? status}</StatusBadge><p className="mt-3 text-2xl font-semibold tabular-nums">{count}</p></Card>)}</section>
      </>}
  </PlatformShell>;
}
