"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Banknote, ChevronDown, ClipboardList, LayoutDashboard, MapPin, Package, Plus, ReceiptText, RotateCcw, Settings2, Store, Tags, Truck, TruckElectric, UserRoundCheck, UsersRound, Wallet, Warehouse, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import type { SessionUser } from "@/lib/auth/session.types";
import { NoAccess } from "@/components/shared/no-access";
import { CompanyLogo } from "@/components/shared/company-logo";
import { useCompanyLogoVersion } from "@/features/companies/company-logo-store";
import { canAccessWorkspaceRoute, canCreateParcels, matchesWorkspaceRoute, workspaceRoutesFor } from "./workspace-access";
import styles from "./app-shell.module.css";
import { BannerSlot } from "./banner-slot";
import { UserMenu } from "./user-menu";
import { GlobalSearch } from "./global-search";
import { RequestsBadge, RequestsNavLink } from "./requests-badge";
import { useRequestCount } from "@/features/search/use-request-counts";
import { roleLabelFor } from "./role-label";

type NavigationItem = {
  href: string;
  label: TranslationKey;
  title?: TranslationKey;
  icon: LucideIcon;
  group: TranslationKey | null;
};

const navigation: NavigationItem[] = [
  { href: "/app", label: "Overview", icon: LayoutDashboard, group: "Workspace" },
  { href: "/app/live-map", label: "Live Tracking", icon: MapPin, group: "Workspace" },
  { href: "/app/operations", label: "Today's work", icon: ClipboardList, group: "Parcel operations" },
  { href: "/app/parcels", label: "Parcels", icon: Package, group: "Parcel operations" },
  { href: "/app/pickups", label: "Pickup requests", icon: Truck, group: "Parcel operations" },
  { href: "/app/requests", label: "Merchant requests", icon: ReceiptText, group: "Parcel operations" },
  { href: "/app/pricing", label: "Delivery pricing", icon: Tags, group: "Company resources" },
  { href: "/app/merchants", label: "Merchants", icon: Store, group: "Company resources" },
  { href: "/app/drivers", label: "Drivers", icon: UserRoundCheck, group: "Company resources" },
  { href: "/app/vehicles", label: "Vehicles", icon: TruckElectric, group: "Company resources" },
  { href: "/app/warehouses", label: "Warehouses", icon: Warehouse, group: "Company resources" },
  { href: "/app/settings", label: "Company settings", icon: Settings2, group: "Company resources" },
  { href: "/app/team", label: "Team", icon: UsersRound, group: "Company resources" },
  { href: "/app/returns", label: "Returns", icon: RotateCcw, group: "Returns & finance" },
  { href: "/app/collections", label: "COD & collections", icon: Banknote, group: "Returns & finance" },
  { href: "/app/settlements", label: "Merchant settlements", icon: Wallet, group: "Returns & finance" },
  { href: "/app/account", label: "Account & security", icon: Settings2, group: null },
];

const navigationGroups = ["Workspace", "Parcel operations", "Company resources", "Returns & finance"] as const;

const matchesRoute = matchesWorkspaceRoute;

/** Header titles for pages below a navigation section. */
const detailTitles: { match: (pathname: string) => boolean; title: TranslationKey }[] = [
  { match: pathname => pathname === "/app/merchants/accounts", title: "Merchant accounts" },
  { match: pathname => pathname === "/app/merchants/new", title: "merchantPage.newMerchant" },
  { match: pathname => /^\/app\/merchants\/[^/]+\/edit$/.test(pathname), title: "merchantPage.editMerchant" },
  { match: pathname => /^\/app\/merchants\/[^/]+$/.test(pathname), title: "Merchant details" },
  { match: pathname => /^\/app\/parcels\/[^/]+$/.test(pathname), title: "Parcel details" },
  { match: pathname => pathname === "/app/settlements/new", title: "Preview settlement" },
  { match: pathname => /^\/app\/settlements\/[^/]+$/.test(pathname), title: "Settlement details" },
];

function navigationLabel(item: NavigationItem, user: SessionUser): NavigationItem {
  return user.role === "OPERATIONS" && item.href === "/app/vehicles" ? { ...item, label: "Vehicle assignment" } : item;
}

function NavigationLink({ item, onNavigate }: { item: NavigationItem; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t } = useLocale();
  const active = matchesRoute(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={`${styles.sidebarItem} ${active ? styles.active : ""}`}
    >
      <Icon aria-hidden="true" strokeWidth={1.7} />
      <span>{t(item.label)}</span>
    </Link>
  );
}

function NavigationGroup({ label, items, onNavigate }: { label: TranslationKey; items: NavigationItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t } = useLocale();
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const active = items.some(item => matchesRoute(pathname, item.href));
  const [state, setState] = useState({ pathname, expanded: true });

  // Reveal a newly visited route without resetting the user's other groups.
  if (state.pathname !== pathname) {
    setState({ pathname, expanded: active || state.expanded });
  }

  useEffect(() => {
    if (active && state.expanded) {
      panelRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [active, pathname, state.expanded]);

  return (
    <div>
      <button
        type="button"
        aria-expanded={state.expanded}
        aria-controls={panelId}
        className={styles.navigationGroup}
        onClick={() => setState({ pathname, expanded: !state.expanded })}
      >
        <span>{t(label)}</span>
        <ChevronDown aria-hidden="true" strokeWidth={1.7} className={state.expanded ? "" : styles.groupCollapsed} />
      </button>
      <div id={panelId} ref={panelRef} hidden={!state.expanded}>
        {items.map(item => <NavigationLink key={item.href} item={item} onNavigate={onNavigate} />)}
      </div>
    </div>
  );
}

/** OD-220: the company's logo in a fixed square frame and its name; it links to Overview. Without a company (not reachable in this shell) the Fleetora mark stands in. */
function CompanyIdentity({ user, onNavigate }: { user: SessionUser; onNavigate?: () => void }) {
  const { t } = useLocale();
  const company = user.company;
  const logoVersion = useCompanyLogoVersion(company);
  const focus = "flex min-w-0 items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar-navy";
  if (!company) {
    return (
      <Link href="/app" onClick={onNavigate} className={focus}>
        <Image src="/fleetora-logo.png" alt="Fleetora" width={48} height={48} className="size-12 shrink-0 object-contain" />
        <span className="min-w-0 break-words text-sm font-semibold leading-5 text-sidebar-foreground">{t("Platform administration")}</span>
      </Link>
    );
  }
  return (
    <Link href="/app" onClick={onNavigate} title={company.name} className={focus}>
      <CompanyLogo name={company.name} size={48} fit="contain" companyId={company.id} version={logoVersion} />
      <span className="line-clamp-2 min-w-0 break-words text-sm font-semibold leading-5 text-sidebar-foreground">{company.name}</span>
    </Link>
  );
}

function PoweredBy() {
  const { t } = useLocale();
  return (
    <p className="flex items-center gap-2 px-6 py-3 text-xs text-sidebar-muted">
      <Image src="/fleetora-logo.png" alt="" aria-hidden="true" width={16} height={16} className="size-4 shrink-0 object-contain" />
      <span>{t("Powered by Fleetora")}</span>
    </p>
  );
}

function WorkspaceNavigation({ user, onNavigate }: { user: SessionUser; onNavigate?: () => void }) {
  const { t } = useLocale();
  const routes = workspaceRoutesFor(user);
  const visible = navigation.filter(item => routes.includes(item.href)).map(item => navigationLabel(item, user));
  return (
    <nav aria-label={t("Primary navigation")} className={styles.navigation}>
      {navigationGroups.map(label => {
        const items = visible.filter(item => item.group === label);
        return items.length > 0 ? <NavigationGroup key={label} label={label} items={items} onNavigate={onNavigate} /> : null;
      })}
    </nav>
  );
}

/** Language choice inside the mobile navigation; on desktop it lives in the user menu. */
function LanguageChoice() {
  const { locale, setLocale, t } = useLocale();
  return (
    <div role="group" aria-label={t("Language")} className="mb-1 flex gap-2 px-3">
      {(["en", "ar"] as const).map(option => (
        <Button key={option} type="button" variant="ghost" lang={option} aria-pressed={locale === option}
          aria-label={t(option === "en" ? "Switch language to English" : "Switch language to Arabic")}
          onClick={() => setLocale(option)}
          className={`min-h-10 flex-1 rounded-md border border-sidebar-border text-sidebar-muted hover:bg-brand-navy-hover hover:text-sidebar-foreground focus-visible:ring-offset-sidebar-navy ${locale === option ? "bg-brand-navy-hover text-sidebar-foreground" : ""}`}>
          {option === "en" ? "English" : "العربية"}
        </Button>
      ))}
    </div>
  );
}

/** The account block of the mobile navigation (below 1024px); the desktop equivalent is the header user menu. */
function MobileAccount({ user, accountActions, requests, onNavigate }: { user: SessionUser; accountActions: ReactNode; requests: number | null; onNavigate?: () => void }) {
  const { t } = useLocale();
  return (
    <div className="min-w-0 shrink-0 border-t border-sidebar-border px-3 pt-3">
      <div className="mb-2 flex min-w-0 items-center gap-3 px-3">
        <span aria-hidden="true" className={styles.accountAvatar}>{user.name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("")}</span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-sidebar-foreground" title={user.name}>{user.name}</p>
          <p className="mt-1 truncate text-xs text-sidebar-muted">{roleLabelFor(user, t)}</p>
        </div>
      </div>
      <RequestsNavLink total={requests} onNavigate={onNavigate} />
      <NavigationLink item={{ href: "/app/account", label: "Account & security", icon: Settings2, group: null }} onNavigate={onNavigate} />
      <LanguageChoice />
      {accountActions}
      <PoweredBy />
    </div>
  );
}

function MobileNavigation({ user, accountActions, requests }: { user: SessionUser; accountActions: ReactNode; requests: number | null }) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      // The company identity precedes the close button in the DOM, so name the initial focus explicitly.
      closeRef.current?.focus();
      dialog.querySelector('nav [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("Open navigation")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="size-10 rounded-md text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-5">
          <path d="M3.25 5.25h13.5M3.25 10h13.5M3.25 14.75h13.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </Button>
      <dialog
        ref={dialogRef}
        aria-labelledby="mobile-navigation-title"
        onClose={() => setOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}
        className="fixed inset-y-0 start-0 end-auto m-0 h-dvh max-h-none w-72 max-w-[84vw] border-0 bg-sidebar-navy p-0 text-sidebar-foreground shadow-lg backdrop:bg-sidebar-navy/55"
      >
        <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
          <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-4">
            <h2 id="mobile-navigation-title" className="sr-only">{t("Open navigation")}</h2>
            <CompanyIdentity user={user} onNavigate={() => setOpen(false)} />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Close navigation")}
              ref={closeRef}
              onClick={() => setOpen(false)}
              className="size-10 shrink-0 rounded-md text-sidebar-foreground hover:bg-brand-navy-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar-navy"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-5">
                <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </Button>
          </div>
          <WorkspaceNavigation user={user} onNavigate={() => setOpen(false)} />
          <MobileAccount user={user} accountActions={accountActions} requests={requests} onNavigate={() => setOpen(false)} />
        </div>
      </dialog>
    </>
  );
}

function DesktopSidebar({ user }: { user: SessionUser }) {
  return (
    <aside aria-label="Workspace sidebar" className="sticky top-0 hidden h-dvh min-h-0 w-[var(--size-sidebar)] shrink-0 flex-col bg-sidebar-navy text-sidebar-foreground lg:flex">
      <div className="flex h-16 shrink-0 items-center border-b border-sidebar-border px-4">
        <CompanyIdentity user={user} />
      </div>
      <WorkspaceNavigation user={user} />
      <div className="shrink-0 border-t border-sidebar-border">
        <PoweredBy />
      </div>
    </aside>
  );
}

/** OD-220: the navy "+ New parcel" action for the roles that may create parcels; an icon button below 1024px. */
function NewParcelAction() {
  const { t } = useLocale();
  return (
    <Button asChild variant="navy" className="min-h-10 min-w-10 px-2.5 lg:px-4">
      <Link href="/app/parcels/new" aria-label={t("+ New parcel")}>
        <Plus aria-hidden="true" className="lg:hidden" />
        <span aria-hidden="true" className="hidden lg:inline">{t("+ New parcel")}</span>
      </Link>
    </Button>
  );
}

export function AppShell({ user, accountActions, children }: { user: SessionUser; accountActions: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const { t, locale } = useLocale();
  const section = navigation.find(item => matchesRoute(pathname, item.href));
  const page = section ? navigationLabel(section, user) : undefined;
  const pageTitle = t(detailTitles.find(entry => entry.match(pathname))?.title ?? page?.title ?? page?.label ?? "Overview");
  const allowed = canAccessWorkspaceRoute(user, pathname);
  const mapPage = pathname === "/app/live-map";
  const companyName = user.company?.name;
  const requests = useRequestCount(user);
  useEffect(() => {
    document.title = `${pageTitle} | ${companyName ?? "Fleetora"}`;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale, pageTitle, companyName]);
  return (
    <div className={`flex min-w-0 w-full bg-background text-foreground ${mapPage ? "h-dvh overflow-hidden" : "min-h-svh"}`}>
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-surface px-4 py-3 font-medium text-foreground shadow-md outline-none focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("Skip to content")}
      </a>
      <DesktopSidebar user={user} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center border-b border-border bg-surface px-4 text-foreground sm:px-6 lg:px-8">
          <div className="flex w-full min-w-0 items-center gap-2 sm:gap-3">
            <div className="shrink-0 lg:hidden">
              <MobileNavigation user={user} accountActions={accountActions} requests={requests} />
            </div>
            <h1 className={styles.headerTitle} title={pageTitle}>{pageTitle}</h1>
            <GlobalSearch user={user} />
            <div className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-3">
              <RequestsBadge total={requests} />
              {canCreateParcels(user) && <NewParcelAction />}
              <div className="hidden lg:block">
                <UserMenu user={user} />
              </div>
            </div>
          </div>
        </header>
        <BannerSlot user={user} />
        <main id="main-content" tabIndex={-1} className={`min-w-0 flex-1 outline-none ${mapPage ? "min-h-0 overflow-hidden" : "px-4 py-6 sm:px-6 lg:px-8"}`}>
          {allowed ? children : <div className={mapPage ? "px-4 py-6 sm:px-6 lg:px-8" : undefined}><NoAccess /></div>}
        </main>
      </div>
    </div>
  );
}
