"use client";
import { StatusBadge } from "@/components/ui/status-badge";
import { CompanyLogo } from "@/components/shared/company-logo";
import { useLocale } from "@/lib/i18n";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { useCompanyLogoVersion } from "@/features/companies/company-logo-store";
import { companyPlanName, type Company } from "@/features/companies/company-contract";
import { companyStatuses, subscriptionPhases } from "@/features/companies/company-copy";
import type { SubscriptionPhase } from "@/lib/auth/session.types";

/** OD-211: logo, company name, status and plan. The app shell owns the page h1 ("Company settings"); the name is the h2 under it. */
export function SettingsHeader({ company, phase }: { company: Company; phase: SubscriptionPhase | undefined }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const { user } = useProtectedSession();
  const version = useCompanyLogoVersion(user.company);
  const pick = ([en, ar]: readonly [string, string]) => (locale === "ar" ? ar : en);
  return <header data-testid="settings-header" className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6">
    <CompanyLogo name={company.name} size={72} companyId={user.company?.id} version={version} />
    <div className="min-w-0 flex-1">
      <h2 className="break-words text-2xl font-semibold leading-8 text-brand-navy">{company.name}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <StatusBadge value={company.status}>{pick(companyStatuses[company.status] ?? [company.status, company.status])}</StatusBadge>
        {phase && phase !== "ACTIVE" && <StatusBadge value={phase}>{pick(subscriptionPhases[phase])}</StatusBadge>}
        <span>{c("Plan", "الباقة")}: <span className="font-medium text-foreground">{companyPlanName(company.platformPlan, locale) ?? "—"}</span></span>
      </div>
    </div>
  </header>;
}
