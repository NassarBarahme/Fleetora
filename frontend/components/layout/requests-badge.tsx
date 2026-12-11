"use client";

import Link from "next/link";
import { Inbox } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import styles from "./app-shell.module.css";

export const formatRequestCount = (total: number) => (total > 99 ? "99+" : String(total));

/** OD-220: "New requests" in the header (links to the Requests page). Hidden while nothing waits. */
export function RequestsBadge({ total }: { total: number | null }) {
  const { t } = useLocale();
  if (!total) return null;
  const count = formatRequestCount(total);
  return (
    <Link
      href="/app/requests"
      aria-label={`${t("New requests")}: ${count}`}
      className="hidden min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
    >
      <Inbox aria-hidden="true" className="size-5" strokeWidth={1.7} />
      <span aria-hidden="true" className="hidden xl:inline">{t("New requests")}</span>
      <span aria-hidden="true" className="min-w-6 rounded-full bg-primary-soft px-2 text-center text-xs font-semibold tabular-nums text-foreground">{count}</span>
    </Link>
  );
}

/** The same count inside the mobile navigation, where the header has no room for it. */
export function RequestsNavLink({ total, onNavigate }: { total: number | null; onNavigate?: () => void }) {
  const { t } = useLocale();
  if (!total) return null;
  const count = formatRequestCount(total);
  return (
    <Link href="/app/requests" aria-label={`${t("New requests")}: ${count}`} onClick={onNavigate} className={styles.sidebarItem}>
      <Inbox aria-hidden="true" strokeWidth={1.7} />
      <span aria-hidden="true">{t("New requests")}</span>
      <span aria-hidden="true" className="ms-auto min-w-6 rounded-full bg-sidebar-foreground/15 px-2 text-center text-xs font-semibold tabular-nums">{count}</span>
    </Link>
  );
}
