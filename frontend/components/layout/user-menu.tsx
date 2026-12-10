"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Building2, ChevronDown, Settings2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LogoutControl } from "@/features/auth/logout/logout-control";
import { requestHeadquartersEditor } from "@/features/company-hq/hq-client";
import { useLocale } from "@/lib/i18n";
import type { SessionUser } from "@/lib/auth/session.types";
import { canAccessWorkspaceRoute } from "./workspace-access";
import { roleLabelFor } from "./role-label";

const itemClass = "flex min-h-10 cursor-pointer items-center gap-2 rounded-sm px-3 text-sm font-medium outline-none focus:bg-secondary";

/**
 * OD-220 header user menu: who is signed in, the account page, company settings and headquarters
 * (administrators only), the language choice and Log out. Sign-out lives here and in the mobile
 * navigation, never in the desktop sidebar (OD-24 as amended).
 */
export function UserMenu({ user }: { user: SessionUser }) {
  const { t, locale, setLocale } = useLocale();
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const pathname = usePathname();
  const router = useRouter();
  const canManage = user.role === "COMPANY_ADMIN" && canAccessWorkspaceRoute(user, "/app/settings");
  return (
    <DropdownMenu dir={locale === "ar" ? "rtl" : "ltr"}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" aria-label={`${t("Account menu")}: ${user.name}`} className="min-h-10 min-w-10 max-w-64 gap-2 px-2 text-foreground hover:bg-accent focus-visible:ring-offset-surface">
          <UserRound aria-hidden="true" className="size-5" />
          <bdi className="hidden min-w-0 truncate text-start lg:block">{user.name}</bdi>
          <ChevronDown aria-hidden="true" className="hidden size-4 lg:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-var(--space-6))]">
        <div className="space-y-1 border-b border-border px-3 pb-3 pt-2">
          <p className="break-words text-sm font-semibold leading-5" dir="auto">{user.name}</p>
          <p className="text-xs text-muted-foreground">{roleLabelFor(user, t)}</p>
          {user.company && <p className="break-words text-xs text-muted-foreground" dir="auto">{user.company.name}</p>}
        </div>
        <div className="pt-1">
          <DropdownMenuItem asChild className={itemClass}>
            <Link href="/app/account"><Settings2 aria-hidden="true" className="size-4" strokeWidth={1.7} />{t("Account & security")}</Link>
          </DropdownMenuItem>
          {canManage && (
            <>
              <DropdownMenuItem asChild className={itemClass}>
                <Link href="/app/settings"><Settings2 aria-hidden="true" className="size-4" strokeWidth={1.7} />{c("Company settings", "إعدادات الشركة")}</Link>
              </DropdownMenuItem>
              <DropdownMenuItem className={itemClass}
                onSelect={() => { if (pathname !== "/app/settings" || !requestHeadquartersEditor()) router.push("/app/settings#headquarters"); }}>
                <Building2 aria-hidden="true" className="size-4" strokeWidth={1.7} />{c("Headquarters", "المقر")}
              </DropdownMenuItem>
            </>
          )}
        </div>
        <div className="mt-1 border-t border-border pt-1">
          <DropdownMenuRadioGroup aria-label={t("Language")} value={locale} onValueChange={value => { if (value === "ar" || value === "en") setLocale(value); }}>
            <DropdownMenuRadioItem value="en" lang="en" aria-label={t("Switch language to English")}>English</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="ar" lang="ar" aria-label={t("Switch language to Arabic")}>العربية</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </div>
        <div className="mt-1 border-t border-border pt-1">
          <LogoutControl tone="surface" menuItem />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
