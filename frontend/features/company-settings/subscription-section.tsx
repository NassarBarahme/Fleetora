"use client";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { UsageMeter } from "@/components/ui/usage-meter";
import { useLocale } from "@/lib/i18n";
import { formatDate } from "@/lib/date-time";
import { companyPlanName, type Company, type CompanyUsage } from "@/features/companies/company-contract";
import { companyErrors, levelCopy, subscriptionPhases, usageCopy } from "@/features/companies/company-copy";
import type { SessionSubscription } from "@/lib/auth/session.types";
import { SettingsCard } from "./settings-card";

export type UsageState = { status: "loading" } | { status: "ready"; usage: CompanyUsage } | { status: "error"; reason: string };

/** OD-213: read-only plan, end date, OD-95 phase and usage against the limits. Nothing here is editable. */
export function SubscriptionSection({ company, subscription, usage, retry }: { company: Company; subscription: SessionSubscription | undefined; usage: UsageState; retry: () => void }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const pick = ([en, ar]: readonly [string, string]) => (locale === "ar" ? ar : en);
  const phase = subscription?.phase ?? "ACTIVE";
  return <SettingsCard id="subscription" icon={CreditCard} title={c("Subscription", "الاشتراك")}
    hint={c("Your plan and how much of it you use. The Fleetora platform team manages the plan.", "باقتك وكم تستخدم منها. فريق منصة Fleetora هو من يدير الباقة.")}>
    <dl className="grid gap-4 sm:grid-cols-3">
      <div><dt className="text-sm text-muted-foreground">{c("Plan", "الباقة")}</dt><dd className="mt-1 font-semibold text-brand-navy">{companyPlanName(company.platformPlan, locale) ?? "—"}</dd></div>
      <div><dt className="text-sm text-muted-foreground">{c("Status", "الحالة")}</dt><dd className="mt-1">
        <StatusBadge value={phase}>{phase === "ACTIVE" ? c("Active", "نشط") : pick(subscriptionPhases[phase])}</StatusBadge></dd></div>
      <div><dt className="text-sm text-muted-foreground">{c("Ends on", "ينتهي في")}</dt><dd className="mt-1 font-semibold text-brand-navy">
        {subscription?.endsOn ? <bdi dir="ltr" className="tabular-nums">{formatDate(subscription.endsOn, locale)}</bdi> : c("No end date", "بلا تاريخ انتهاء")}</dd></div>
      {phase === "GRACE" && subscription?.graceEndsOn && <div><dt className="text-sm text-muted-foreground">{c("Grace period ends on", "تنتهي فترة السماح في")}</dt>
        <dd className="mt-1 font-semibold text-brand-navy"><bdi dir="ltr" className="tabular-nums">{formatDate(subscription.graceEndsOn, locale)}</bdi></dd></div>}
      {phase === "READ_ONLY" && subscription?.readOnlySince && <div><dt className="text-sm text-muted-foreground">{c("Read-only since", "للقراءة فقط منذ")}</dt>
        <dd className="mt-1 font-semibold text-brand-navy"><bdi dir="ltr" className="tabular-nums">{formatDate(subscription.readOnlySince, locale)}</bdi></dd></div>}
    </dl>
    <div className="space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-semibold text-brand-navy">{c("Usage", "الاستخدام")}</h3>
      {usage.status === "loading" && <p role="status" className="text-sm text-muted-foreground">{c("Loading usage…", "جارٍ تحميل الاستخدام…")}</p>}
      {usage.status === "error" && <div role="alert" className="space-y-3 rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">
        <p className="font-medium">{c("Usage could not be loaded", "تعذّر تحميل الاستخدام")}</p>
        <p>{c(...(companyErrors[usage.reason] ?? companyErrors.unavailable))}</p>
        <Button variant="outline" size="sm" onClick={retry}>{c("Retry", "إعادة المحاولة")}</Button>
      </div>}
      {usage.status === "ready" && <div className="grid gap-3 sm:grid-cols-2">
        {usage.usage.items.map(item => <UsageMeter key={item.key} label={pick(usageCopy[item.key])} used={item.used} limit={item.limit} level={item.level}
          statusText={pick(levelCopy[item.level])} unlimitedText={pick(levelCopy.UNLIMITED)} />)}
      </div>}
      {usage.status === "ready" && <p className="text-xs text-muted-foreground">{c("Parcels are counted for the current calendar month.", "تُحسب الطرود للشهر الميلادي الحالي.")}</p>}
    </div>
  </SettingsCard>;
}
