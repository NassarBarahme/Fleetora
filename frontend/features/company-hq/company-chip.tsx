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
import { requestHeadquartersEditor, useCompanyHeadquarters } from "./hq-client";

/** Up to two letters from the first two words; Arabic names keep their first letters. */
export function companyInitials(name: string): string {
  const words = name.replace(/^(شركة|مؤسسة)\s+/, "").trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map(word => Array.from(word.replace(/^ال(?=\S{2,})/, ""))[0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

const statusCopy = {
  ACTIVE: { en: "Active", ar: "نشطة" },
  PENDING: { en: "Pending approval", ar: "بانتظار الموافقة" },
  REJECTED: { en: "Rejected", ar: "مرفوضة" },
} as const;

/**
 * Header company context (OD-25 / UI-00): amber initials avatar, the company name and a
 * "city · status" line. Company administrators open a menu to settings and headquarters.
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
  if (!company) return null;
  const status = company.approvalStatus ?? "ACTIVE";
  const initials = companyInitials(company.name);

  const avatar = <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{initials}</span>;
  const subline = <span className="flex min-w-0 items-center gap-1.5 text-xs text-sidebar-muted">
    {city && <><span data-testid="company-chip-city" className="min-w-0 truncate sm:whitespace-normal">{city}</span><span aria-hidden="true">·</span></>}
    <StatusBadge value={status} className="px-2 py-0">{statusCopy[status][locale]}</StatusBadge>
  </span>;
  // Fits the 64px header: up to two lines on wider screens (a wider chip keeps typical long
  // names whole), one line at 390px; the tooltip and the menu header carry the full name.
  // overflow:clip with a clip margin hides extra lines without cutting tall Arabic glyphs.
  const name = <span data-testid="company-chip-name" className="block min-w-0 truncate text-sm font-semibold leading-5 text-sidebar-foreground sm:line-clamp-2 sm:whitespace-normal sm:break-words sm:text-clip sm:[overflow:clip] sm:[overflow-clip-margin:var(--space-1)]">{company.name}</span>;
  const body = <>{avatar}<span className="flex min-w-0 flex-col text-start">{name}{subline}</span></>;
  const layout = "flex max-h-full min-w-0 max-w-[min(48vw,var(--size-workspace-name-max))] items-center gap-2.5 self-center rounded-lg ps-1 pe-2 lg:max-w-[min(36vw,calc(var(--size-workspace-name-max)+2*var(--space-24)))]";

  if (!canManage) return <div className={layout} title={company.name} data-testid="company-chip">{body}</div>;

  return <DropdownMenu>
    <DropdownMenuTrigger title={company.name} aria-label={c(`Company menu: ${company.name}`, `قائمة الشركة: ${company.name}`)} data-testid="company-chip"
      className={`${layout} cursor-pointer outline-none hover:bg-brand-navy-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar-navy`}>
      {body}
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-sidebar-muted" strokeWidth={1.7} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-var(--space-6))]">
      <div className="flex items-start gap-3 border-b border-border px-3 pb-3 pt-2">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{initials}</span>
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold leading-5 text-foreground">{company.name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{city && <><span>{city}</span><span aria-hidden="true">·</span></>}<StatusBadge value={status} className="px-2 py-0.5">{statusCopy[status][locale]}</StatusBadge></p>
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
