"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Building2, ChevronDown, Settings2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLocale } from "@/lib/i18n";
import { useLocalityName } from "@/features/localities/localities.client";
import type { SessionUser } from "@/lib/auth/session.types";
import { canAccessWorkspaceRoute } from "@/components/layout/workspace-access";
import { CompanyLogo } from "@/components/shared/company-logo";
import { useCompanyLogoVersion } from "@/features/companies/company-logo-store";
import { requestHeadquartersEditor, useCompanyHeadquarters } from "./hq-client";


const statusCopy = {
  ACTIVE: { en: "Active", ar: "نشطة" },
  PENDING: { en: "Pending approval", ar: "بانتظار الموافقة" },
  REJECTED: { en: "Rejected", ar: "مرفوضة" },
} as const;

/**
 * Company-first header context (OD-219 / UI-00): the round company mark and the company name
 * on one line, with a status badge only while the company is not ACTIVE. Company administrators
 * open a menu with the full name, "city · status", company settings and headquarters.
 */
export function CompanyChip({ user }: { user: SessionUser }) {
  const { locale } = useLocale();
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const pathname = usePathname();
  const router = useRouter();
  const canManage = user.role === "COMPANY_ADMIN" && canAccessWorkspaceRoute(user, "/app/settings");
  const { state } = useCompanyHeadquarters(user);
  const city = useLocalityName(user.orgId ? { userId: user.id, companyId: user.orgId } : null, state.status === "ready" ? state.headquarters?.locality : null, locale);
  const company = user.company;
  const logoVersion = useCompanyLogoVersion(company);
  if (!company) return null;
  const status = company.approvalStatus ?? "ACTIVE";

  const avatar = <CompanyLogo name={company.name} size={36} shape="circle" companyId={company.id} version={logoVersion} />;
  // One truncating line; the tooltip and the menu header carry the full name. Below 640px only the
  // mark shows, so the name stays available to assistive technology.
  const name = <span data-testid="company-chip-name" className="hidden min-w-0 truncate text-sm font-semibold leading-5 text-sidebar-foreground sm:block">{company.name}</span>;
  const body = <>
    {avatar}
    <span className="sr-only sm:hidden">{company.name}</span>
    {name}
    {status !== "ACTIVE" && <StatusBadge value={status} className="hidden shrink-0 px-2 py-0 sm:inline-flex">{statusCopy[status][locale]}</StatusBadge>}
  </>;
  const layout = "flex min-w-0 max-w-[min(40vw,var(--size-workspace-name-max))] shrink items-center gap-2.5 self-center rounded-lg ps-1 pe-2 sm:max-w-[min(32vw,var(--size-workspace-name-max))]";

  if (!canManage) return <div className={layout} title={company.name} data-testid="company-chip">{body}</div>;

  return <DropdownMenu>
    <DropdownMenuTrigger title={company.name} aria-label={c(`Company menu: ${company.name}`, `قائمة الشركة: ${company.name}`)} data-testid="company-chip"
      className={`${layout} cursor-pointer outline-none hover:bg-brand-navy-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar-navy`}>
      {body}
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-sidebar-muted" strokeWidth={1.7} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-var(--space-6))]">
      <div className="flex items-start gap-3 border-b border-border px-3 pb-3 pt-2">
        {avatar}
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold leading-5 text-foreground">{company.name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{city && <><span data-testid="company-chip-city">{city}</span><span aria-hidden="true">·</span></>}<StatusBadge value={status} className="px-2 py-0.5">{statusCopy[status][locale]}</StatusBadge></p>
        </div>
      </div>
      <div className="pt-1">
        <DropdownMenuItem asChild className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm px-3 text-sm font-medium outline-none focus:bg-secondary">
          <Link href="/app/settings"><Settings2 aria-hidden="true" className="size-4" strokeWidth={1.7} />{c("Company settings", "إعدادات الشركة")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm px-3 text-sm font-medium outline-none focus:bg-secondary"
          onSelect={() => { if (pathname !== "/app/settings" || !requestHeadquartersEditor()) router.push("/app/settings#headquarters"); }}>
          <Building2 aria-hidden="true" className="size-4" strokeWidth={1.7} />{c("Headquarters", "المقر")}
        </DropdownMenuItem>
      </div>
    </DropdownMenuContent>
  </DropdownMenu>;
}
