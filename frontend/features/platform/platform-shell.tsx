"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserRound } from "lucide-react";
import { LanguageSwitcher, useLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { LogoutControl } from "@/features/auth/logout/logout-control";
import type { PlatformMe } from "./platform-contract";

export function platformRoleName(role: string, locale: string) {
  const names: Record<string, [string, string]> = { SUPER_ADMIN: ["Super Admin", "المسؤول الأعلى"], COMPANY_MANAGER: ["Company manager", "مدير الشركات"], BILLING: ["Billing", "الفوترة"], SUPPORT: ["Support (read-only)", "الدعم (قراءة فقط)"] };
  return names[role]?.[locale === "ar" ? 1 : 0] ?? role;
}

export function PlatformShell({ identity, children }: { identity: PlatformMe | null; children: ReactNode }) {
  const { locale } = useLocale();
  const pathname = usePathname();
  const ar = locale === "ar";
  const links = [["/platform", ar ? "نظرة عامة" : "Overview"], ["/platform/companies", ar ? "الشركات" : "Companies"], ["/platform/team", ar ? "الفريق" : "Team"]];
  return <div className="min-h-svh bg-background text-foreground">
    <header className="border-b border-sidebar-border bg-sidebar-navy px-4 py-4 text-sidebar-foreground sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
        <Link href="/platform" className="rounded-md border border-sidebar-border px-3 py-2 text-sm font-semibold">{ar ? "منصة Fleetora" : "Fleetora Platform"}</Link>
        <div className="flex items-center gap-2">
          <LanguageSwitcher tone="inverse" />
          <DropdownMenu dir={ar ? "rtl" : "ltr"}>
            <DropdownMenuTrigger asChild><Button variant="ghost" aria-label={ar ? "قائمة المستخدم" : "User menu"} className="text-sidebar-foreground hover:bg-brand-navy-hover hover:text-sidebar-foreground"><UserRound aria-hidden="true" className="size-4" /><span className="hidden sm:inline">{identity?.name ?? (ar ? "الحساب" : "Account")}</span></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {identity && <div className="space-y-1 border-b border-border px-3 py-2"><p className="font-semibold">{identity.name}</p><p className="text-sm text-muted-foreground">{platformRoleName(identity.role, locale)}</p></div>}
              <LogoutControl tone="surface" menuItem />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <nav aria-label={ar ? "تنقل المنصة" : "Platform navigation"} className="flex w-full gap-2 overflow-x-auto">
          {links.map(([href, label]) => {
            const active = href === "/platform" ? pathname === href : pathname.startsWith(href);
            return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`min-h-10 whitespace-nowrap rounded-md border-s-4 px-4 py-2 text-sm font-medium ${active ? "border-primary bg-brand-navy-hover text-sidebar-foreground" : "border-transparent text-sidebar-muted hover:bg-brand-navy-hover hover:text-sidebar-foreground"}`}>{label}</Link>;
          })}
        </nav>
      </div>
    </header>
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">{children}</main>
  </div>;
}
