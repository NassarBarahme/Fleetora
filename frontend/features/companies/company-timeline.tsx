"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isSubscription, type Subscription } from "@/features/plans/subscription-contract";
import { formatDate, formatDateTime } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useCompanyRequest } from "./company-client";
import type { StatusHistoryEntry } from "./company-contract";
import { companyStatuses } from "./company-copy";
import { companyTimeline, type TimelineEntry, type TimelineFilter } from "./company-timeline-model";

type Copy = [string, string];
const FILTERS: [TimelineFilter, Copy][] = [["ALL", ["All", "الكل"]], ["STATUS", ["Status", "الحالة"]], ["PLAN", ["Plan", "الباقة"]]];
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** OD-76: one company timeline (status and plan changes), filterable, with labelled fields; no internal codes. */
export function CompanyTimeline({ companyId, statusHistory }: { companyId: string; statusHistory: StatusHistoryEntry[] }) {
  const { locale } = useLocale(), ar = locale === "ar", c = (en: string, arabic: string) => (ar ? arabic : en), pick = ([en, arabic]: Copy) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const [filter, setFilter] = useState<TimelineFilter>("ALL");
  const [reload, setReload] = useState(0);
  const [plans, setPlans] = useState<{ key: number; value: Subscription["assignments"] | null } | null>(null);
  useEffect(() => {
    let active = true;
    void request({ action: "subscription", companyId }).then((result) => {
      if (active) setPlans({ key: reload, value: result.status === "ready" && isSubscription(result.data) ? result.data.assignments : null });
    });
    return () => { active = false; };
  }, [request, companyId, reload]);
  const entries = companyTimeline(statusHistory, plans?.value ?? [], filter);
  const status = (value: string) => c(...(companyStatuses[value] ?? [value, value]));
  const planName = (label: { nameAr: string; nameEn: string; version: number } | null) =>
    label ? `${ar ? label.nameAr : label.nameEn} · ${c("Version", "الإصدار")} ${label.version}` : "—";
  const arrow = ar ? "←" : "→";
  const change = (entry: TimelineEntry) => entry.kind === "status"
    ? entry.action === "SINCE_REGISTRATION" ? c("Active since registration", "نشطة منذ التسجيل")
      : entry.from ? `${status(entry.from)} ${arrow} ${status(entry.to)}` : status(entry.to)
    : entry.from ? `${ar ? entry.from.nameAr : entry.from.nameEn} ${arrow} ${planName(entry.to)}` : planName(entry.to);
  const reason = (entry: TimelineEntry) => entry.kind === "plan" && entry.system
    ? c("Automatically linked to Legacy", "ربط تلقائي بباقة Legacy")
    : entry.reason;
  return (
    <Card aria-labelledby="company-history-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="company-history-title" className="text-lg font-semibold text-brand-navy">{c("History", "السجل")}</h2>
        <div role="group" aria-label={c("Show", "عرض")} className="flex flex-wrap gap-2">
          {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
            className={cn("inline-flex min-h-10 items-center rounded-full border px-3 text-sm aria-pressed:border-brand-navy aria-pressed:bg-primary-subtle aria-pressed:font-semibold", focusRing)}>{pick(label)}</button>)}
        </div>
      </div>
      {plans && !plans.value && filter !== "STATUS" && <p role="alert" className="text-sm text-danger-foreground">
        {c("Plan changes could not be loaded.", "تعذّر تحميل تغييرات الباقة.")} <Button variant="ghost" size="sm" onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>
      </p>}
      <ol aria-label={c("Company history", "سجل الشركة")} className="divide-y divide-border">
        {entries.map((entry) => <li key={`${entry.kind}:${entry.id}`} className="min-w-0 py-4">
          <p className="mb-2 text-xs font-medium text-muted-foreground">{entry.kind === "status" ? c("Status change", "تغيير الحالة") : c("Plan change", "تغيير الباقة")}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
            <Field label={c("Change", "التغيير")}><span className="font-medium">{change(entry)}</span></Field>
            {entry.kind === "plan" && <Field label={c("Period", "الفترة")}>
              <bdi>{formatDate(entry.startsOn, locale)}</bdi> – {entry.endsOn ? <bdi>{formatDate(entry.endsOn, locale)}</bdi> : c("No end date", "بلا تاريخ انتهاء")}
            </Field>}
            {reason(entry) && <Field label={c("Reason", "السبب")}><span className="break-words">{reason(entry)}</span></Field>}
            <Field label={c("By", "بواسطة")}>{entry.actorName ?? c("System", "النظام")}</Field>
            <Field label={c("Date", "التاريخ")}><bdi>{formatDateTime(entry.at, locale)}</bdi></Field>
          </dl>
        </li>)}
      </ol>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0">{children}</dd></>;
}
