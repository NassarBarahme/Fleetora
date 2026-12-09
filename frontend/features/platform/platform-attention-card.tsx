"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, CircleAlert, CircleCheck, LoaderCircle, TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useCompanyRequest } from "@/features/companies/company-client";
import { formatDate } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ATTENTION_REASONS, attentionHref, attentionReasonCopy, isAttention, limitKeyCopy, type Attention, type AttentionItem, type AttentionReason } from "./platform-attention-contract";

const MAX_ROWS = 8;
/** Badge keys of the shared status map (tone only; the text always names the reason). */
const badgeValue: Record<AttentionReason, string> = { READ_ONLY: "READ_ONLY", GRACE: "GRACE", PENDING_APPROVAL: "PENDING", EXPIRING_SOON: "ENDING_SOON", NEAR_LIMIT: "NEAR_LIMIT" };
const linkClass = "inline-flex min-h-10 min-w-0 items-center gap-2 rounded-sm font-semibold text-brand-navy underline-offset-4 hover:underline";

/** Subscription and plan-limit reasons; pending approvals keep their own card above (same inbox, one source). */
const shown = (item: AttentionItem) => item.reasons.filter((reason) => reason !== "PENDING_APPROVAL");

/**
 * The owner's inbox for subscriptions and limits: grace, read-only, ending within the window and near a plan
 * limit. Each row opens the company. Counts and dates only (BR-049).
 */
export function PlatformAttentionCard({ reload }: { reload: number }) {
  const { locale } = useLocale(), ar = locale === "ar";
  const c = (en: string, arabic: string) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const [state, setState] = useState<{ key: number; data: Attention | null } | null>(null);
  useEffect(() => {
    let active = true;
    void request({ action: "attention" }).then((result) => {
      if (active) setState({ key: reload, data: result.status === "ready" && isAttention(result.data) ? result.data : null });
    });
    return () => { active = false; };
  }, [request, reload]);
  const current = state?.key === reload ? state : null;
  const rows = current?.data ? current.data.items.filter((item) => shown(item).length) : [];
  const total = current?.data ? ATTENTION_REASONS.filter((reason) => reason !== "PENDING_APPROVAL").reduce((sum, reason) => sum + (current.data?.counts[reason] ?? 0), 0) : 0;
  const clear = !!current?.data && rows.length === 0;
  return (
    <Card aria-labelledby="subscription-attention-title" className="p-0 sm:p-0">
      <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 sm:px-5">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-md", clear ? "bg-success-background text-success" : "bg-warning-background text-warning")}>
          {clear ? <CircleCheck aria-hidden="true" className="size-4" /> : <TriangleAlert aria-hidden="true" className="size-4" />}
        </span>
        <h2 id="subscription-attention-title" className="min-w-0 text-lg font-semibold leading-7 text-brand-navy rtl:leading-8">
          {c("Subscriptions and limits", "الاشتراكات والحدود")}
          {total > 0 && <> (<bdi className="tabular-nums">{total.toLocaleString("en")}</bdi>)</>}
        </h2>
      </div>
      <div className="px-4 py-2 sm:px-5">
        {!current && <p role="status" aria-busy="true" className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />{c("Loading subscriptions and limits…", "جارٍ تحميل الاشتراكات والحدود…")}</p>}
        {current && !current.data && <p role="alert" className="flex items-center gap-2 py-2 text-sm text-danger-foreground"><CircleAlert aria-hidden="true" className="size-4 shrink-0" />{c("Subscriptions and limits could not be loaded", "تعذّر تحميل الاشتراكات والحدود")}</p>}
        {clear && <p className="py-2 text-sm font-medium text-foreground">{c("No company is near its subscription end or plan limits.", "لا توجد شركة قريبة من نهاية اشتراكها أو حدود باقتها.")}</p>}
        {rows.length > 0 && <>
          <ul aria-label={c("Companies needing attention", "الشركات التي تحتاج إلى انتباه")} className="divide-y divide-border">
            {rows.slice(0, MAX_ROWS).map((item) => (
              <li key={item.companyId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 space-y-1">
                  <bdi className="block min-w-0 wrap-anywhere text-sm font-medium leading-6">{item.name}</bdi>
                  <p className="flex flex-wrap items-center gap-2 text-xs leading-5 text-muted-foreground">
                    {shown(item).map((reason) => (
                      <StatusBadge key={reason} value={badgeValue[reason]}>{c(...attentionReasonCopy[reason])}</StatusBadge>
                    ))}
                    {item.endsOn && <span>{c("Ends", "ينتهي")} <bdi>{formatDate(item.endsOn, locale)}</bdi></span>}
                    {item.nearLimit.length > 0 && <span>{item.nearLimit.map((key) => c(...limitKeyCopy[key])).join(ar ? "، " : ", ")}</span>}
                  </p>
                </div>
                <Link className={linkClass} href={attentionHref(item)} aria-label={c(`Open ${item.name}`, `فتح ${item.name}`)}>
                  {c("Open company", "فتح الشركة")}
                  <ArrowUpRight aria-hidden="true" className="size-4 text-muted-foreground rtl:-scale-x-100" />
                </Link>
              </li>
            ))}
          </ul>
          {rows.length > MAX_ROWS && <p className="py-2 text-xs text-muted-foreground">{c(`Showing ${MAX_ROWS} of ${rows.length}. Filter the companies list to see the rest.`, `عرض ${MAX_ROWS} من ${rows.length}. استخدم فلاتر قائمة الشركات لرؤية الباقي.`)}</p>}
        </>}
      </div>
    </Card>
  );
}
