"use client";
import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, UserRound, X } from "lucide-react";
import { LanguageSwitcher, useLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { LogoutControl } from "@/features/auth/logout/logout-control";
import type { PlatformMe } from "./platform-contract";

const container = "mx-auto w-full max-w-(--breakpoint-2xl) px-4 sm:px-6 lg:px-8";
const headerButton = "min-h-10 text-sidebar-foreground hover:bg-brand-navy-hover hover:text-sidebar-foreground focus-visible:ring-offset-sidebar-navy";

export function PlatformShell({ identity, children }: { identity: PlatformMe | null; children: ReactNode }) {
  const { locale, t } = useLocale();
  const pathname = usePathname();
  const navigationDialog = useRef<HTMLDialogElement>(null);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const ar = locale === "ar";
  const navigationLabel = ar ? "تنقل المنصة" : "Platform navigation";
  const links = [
    ["/platform", ar ? "نظرة عامة" : "Overview"],
    ["/platform/companies", ar ? "الشركات" : "Companies"],
    ["/platform/plans", ar ? "الباقات" : "Plans"],
    ["/platform/team", ar ? "الفريق" : "Team"],
    // OD-79: the audit log comes after Team.
    ["/platform/audit", ar ? "سجل التدقيق" : "Audit log"],
  ].map(([href, label]) => {
    const active = pathname === href || (href !== "/platform" && pathname.startsWith(`${href}/`));
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        onClick={() => navigationDialog.current?.close()}
        className="relative flex min-h-10 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-sidebar-muted hover:bg-brand-navy-hover hover:text-sidebar-foreground aria-[current=page]:bg-brand-navy-hover aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-foreground aria-[current=page]:before:absolute aria-[current=page]:before:start-0 aria-[current=page]:before:h-3 aria-[current=page]:before:w-0.5 aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-primary"
      >
        {label}
      </Link>
    );
  });

  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="border-b border-sidebar-border bg-sidebar-navy text-sidebar-foreground">
        <div className={`${container} flex h-16 items-center gap-2 md:grid md:grid-cols-[minmax(max-content,1fr)_auto_minmax(0,1fr)] md:gap-3 lg:gap-6`}>
          <Link href="/platform" className="flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-sm text-sm font-semibold sm:text-base md:justify-self-start">
            {ar ? "منصة Fleetora" : "Fleetora Platform"}
          </Link>
          <nav aria-label={navigationLabel} className="hidden items-center gap-1 md:flex">
            {links}
          </nav>
          <div className="ms-auto flex min-w-0 max-w-full items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Open navigation")}
              aria-haspopup="dialog"
              aria-expanded={navigationOpen}
              className={`${headerButton} size-10 md:hidden`}
              onClick={() => {
                navigationDialog.current?.showModal();
                setNavigationOpen(true);
              }}
            >
              <Menu aria-hidden="true" />
            </Button>
            <LanguageSwitcher tone="inverse" />
            <DropdownMenu dir={ar ? "rtl" : "ltr"}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" aria-label={ar ? "قائمة المستخدم" : "User menu"} className={`${headerButton} min-w-10 gap-2 px-2 sm:px-3`}>
                  <UserRound aria-hidden="true" />
                  <bdi className="hidden min-w-0 truncate text-start lg:block">{identity?.name ?? (ar ? "الحساب" : "Account")}</bdi>
                  <ChevronDown aria-hidden="true" className="hidden lg:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-64 overflow-y-auto">
                {identity && (
                  <div className="space-y-1 border-b border-border px-3 py-2">
                    <p className="break-words font-semibold" dir="auto">{identity.name}</p>
                    <p className="text-sm text-muted-foreground">{ar ? "المسؤول الأعلى" : "Super Admin"}</p>
                  </div>
                )}
                <LogoutControl tone="surface" menuItem />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <dialog
        ref={navigationDialog}
        aria-labelledby="platform-navigation-title"
        onClose={() => setNavigationOpen(false)}
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="fixed inset-y-0 start-0 end-auto m-0 h-dvh max-h-none w-72 max-w-[84vw] border-0 bg-sidebar-navy p-0 text-sidebar-foreground backdrop:bg-(--overlay)"
      >
        <div>
          <div className="flex h-16 items-center justify-between gap-3 border-b border-sidebar-border px-4">
            <h2 id="platform-navigation-title" className="text-sm font-semibold text-sidebar-foreground">{navigationLabel}</h2>
            <Button variant="ghost" size="icon" aria-label={t("Close navigation")} className={`${headerButton} size-10`} onClick={() => navigationDialog.current?.close()}>
              <X aria-hidden="true" />
            </Button>
          </div>
          <nav aria-label={navigationLabel} className="grid gap-1 p-4">{links}</nav>
        </div>
      </dialog>
      <main className={`${container} space-y-6 py-6 sm:py-8`}>{children}</main>
    </div>
  );
}
