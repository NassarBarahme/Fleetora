"use client";

import { useId, type CSSProperties, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import { useLocale } from "@/lib/i18n";
import { formatPlanPercentage, type PlatformAnalytics, type RegistrationMonth } from "./platform-analytics-contract";

const number = new Intl.NumberFormat("en");
const compactNumber = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const planColors = [
  "var(--brand-navy)", "var(--in-progress)", "var(--success)", "var(--warning)",
  "var(--muted-foreground)", "var(--danger-foreground)",
];
const tooltipStyle: CSSProperties = {
  background: "var(--surface)", border: "1px solid var(--border-strong)",
  borderRadius: "var(--radius)", color: "var(--foreground)", fontSize: "var(--type-sm)",
  maxWidth: "min(calc(4 * var(--space-16)), 70vw)", whiteSpace: "normal", overflowWrap: "anywhere",
};

function ChartPanel({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const id = useId();
  return (
    <Card aria-labelledby={id} className="flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <h2 id={id} className="text-lg font-semibold leading-7 text-brand-navy rtl:leading-8">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {children}
    </Card>
  );
}

function ChartState({ kind, children }: { kind: "loading" | "error" | "empty"; children: string }) {
  return <p role={kind === "loading" ? "status" : kind === "error" ? "alert" : undefined}
    aria-busy={kind === "loading" || undefined}
    className={`border-t border-border pt-3 text-sm leading-6 ${kind === "error" ? "text-danger-foreground" : "text-muted-foreground"}`}>{children}</p>;
}

function RegistrationChart({ months, title }: { months: RegistrationMonth[]; title: string }) {
  const { locale } = useLocale();
  const rtl = locale === "ar";
  const c = (en: string, ar: string) => rtl ? ar : en;
  const countLabel = c("Registrations", "التسجيلات");
  const partialLabel = c("Partial month", "شهر غير مكتمل");
  const shortMonth = new Intl.DateTimeFormat(`${locale}-u-nu-latn`, { timeZone: "UTC", month: "short" });
  const longMonth = new Intl.DateTimeFormat(`${locale}-u-nu-latn`, { timeZone: "UTC", month: "long", year: "numeric" });
  const data = months.map(item => {
    const date = new Date(`${item.month}-01T00:00:00Z`);
    return { ...item, tick: shortMonth.format(date), label: longMonth.format(date) };
  });
  const currentMonth = data.at(-1);
  const peak = Math.max(...months.map(month => month.count));
  const smallRange = peak > 0 && peak < 5;

  return (
    <>
      <div className="flex w-fit items-center gap-2 rounded-md bg-primary-subtle px-2 py-1 text-sm leading-6 text-brand-navy">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
        {partialLabel}<span aria-hidden="true">·</span>{currentMonth?.label}
      </div>
      {peak > 0 ? (
        <div dir="ltr" className="h-64 min-w-0 sm:h-72">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={data} accessibilityLayer aria-label={title} margin={{ top: 8, right: rtl ? 0 : 8, left: rtl ? 8 : 0, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="month" reversed={rtl} tickFormatter={month => data.find(item => item.month === month)?.tick ?? ""}
                tick={{ fill: "var(--muted-foreground)", fontSize: 14 }} minTickGap={16} tickMargin={10} axisLine={false} tickLine={false} />
              <YAxis orientation={rtl ? "right" : "left"} allowDecimals={false} width={40}
                domain={smallRange ? [0, peak] : [0, "auto"]} ticks={smallRange ? Array.from({ length: peak + 1 }, (_, value) => value) : undefined}
                tickFormatter={value => compactNumber.format(value)}
                tick={{ fill: "var(--muted-foreground)", fontSize: 14 }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} wrapperStyle={{ direction: rtl ? "rtl" : "ltr" }} cursor={{ fill: "var(--primary-subtle)" }}
                isAnimationActive={false} formatter={value => typeof value === "number" ? number.format(value) : value}
                labelFormatter={month => {
                  const item = data.find(entry => entry.month === month);
                  return item?.partial ? `${item.label} · ${partialLabel}` : item?.label;
                }} />
              <Bar dataKey="count" name={countLabel} fill="var(--brand-navy)" maxBarSize={42} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map(item => <Cell key={item.month} fill={item.partial ? "var(--primary)" : "var(--brand-navy)"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <ChartState kind="empty">{c("No company registrations in this period.", "لا توجد تسجيلات شركات خلال هذه الفترة.")}</ChartState>}
      <details className="mt-auto border-t border-border pt-3">
        <summary className="w-fit cursor-pointer rounded-sm text-sm font-semibold leading-6 text-brand-navy">{c("View monthly counts", "عرض الأعداد الشهرية")}</summary>
        <table className="mt-2 w-full text-sm leading-6">
          <caption className="sr-only">{title}</caption>
          <thead><tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="py-2 text-start font-medium">{c("Month", "الشهر")}</th>
            <th scope="col" className="py-2 text-end font-medium">{countLabel}</th>
          </tr></thead>
          <tbody>{data.map(month => (
            <tr key={month.month} className="border-b border-border last:border-0">
              <th scope="row" className="py-2 text-start font-medium">{month.label}{month.partial && ` · ${partialLabel}`}</th>
              <td className="py-2 text-end tabular-nums"><bdi>{number.format(month.count)}</bdi></td>
            </tr>
          ))}</tbody>
        </table>
      </details>
    </>
  );
}

function AssignedPlansChart({ data, title }: { data: Extract<PlatformAnalytics["assignedPlans"], { status: "ready" }>; title: string }) {
  const { locale } = useLocale();
  const rtl = locale === "ar";
  const c = (en: string, ar: string) => rtl ? ar : en;
  if (data.total === 0) return <ChartState kind="empty">{c("No companies to show.", "لا توجد شركات لعرضها.")}</ChartState>;
  const groups = data.groups.map((group, index) => ({
    key: group.planId ?? "unassigned",
    name: (rtl ? group.nameAr : group.nameEn) ?? c("Unassigned", "بلا باقة"),
    detail: group.status === "ARCHIVED" ? c("Archived", "مؤرشفة") : group.legacy ? c("Legacy assignment", "ربط بباقة قديمة") : null,
    count: group.count,
    percentage: formatPlanPercentage(group.count, data.total, locale),
    color: group.planId === null ? "var(--control-border)" : planColors[index % planColors.length],
  }));
  return (
    <>
      <div dir="ltr" className="relative mx-auto h-48 w-full max-w-72 min-w-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart accessibilityLayer aria-label={title}>
            <Pie data={groups} dataKey="count" nameKey="name" innerRadius="66%" outerRadius="90%"
              stroke={groups.length > 1 ? "var(--surface)" : "none"} strokeWidth={2} isAnimationActive={false}>
              {groups.map(group => <Cell key={group.key} fill={group.color} />)}
            </Pie>
            <Tooltip isAnimationActive={false} contentStyle={tooltipStyle} wrapperStyle={{ direction: rtl ? "rtl" : "ltr" }}
              formatter={(value, name, entry) => [typeof value === "number" ? `${number.format(value)} · ${entry.payload.percentage}` : value, name]} />
          </PieChart>
        </ResponsiveContainer>
        <div dir={rtl ? "rtl" : "ltr"} className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <bdi className="text-3xl font-semibold leading-9 tabular-nums">{number.format(data.total)}</bdi>
          <span className="text-sm leading-6 text-muted-foreground">{c("Total companies", "إجمالي الشركات")}</span>
        </div>
      </div>
      <dl aria-label={title} tabIndex={0} className="max-h-56 divide-y divide-border overflow-y-auto rounded-sm">
        {groups.map(group => (
          <div key={group.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-3 py-2 text-sm leading-6">
            <dt className="flex min-w-0 items-start gap-2">
              <span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
              <span className="min-w-0 wrap-anywhere"><bdi>{group.name}</bdi>{group.detail && <span className="block text-muted-foreground">{group.detail}</span>}</span>
            </dt>
            <dd className="text-end font-semibold tabular-nums"><bdi>{number.format(group.count)}</bdi><span className="sr-only"> {c("companies", "شركة")}</span></dd>
            <dd className="text-end text-muted-foreground tabular-nums"><bdi>{group.percentage}</bdi></dd>
          </div>
        ))}
      </dl>
      {groups.length > 1 && <p className="text-sm leading-6 text-muted-foreground">{c("Shares are rounded and may not add to 100%.", "النسب مقرّبة وقد لا يساوي مجموعها 100%.")}</p>}
    </>
  );
}

export function PlatformAnalyticsCharts({ analytics }: { analytics: PlatformAnalytics | "error" | null }) {
  const { locale } = useLocale();
  const c = (en: string, ar: string) => locale === "ar" ? ar : en;
  const growth = c("Company registrations", "تسجيل الشركات");
  const distribution = c("Companies by assigned plan", "الشركات حسب الباقة المعيّنة");
  const registrations = analytics && analytics !== "error" ? analytics.registrations : null;
  const plans = analytics && analytics !== "error" ? analytics.assignedPlans : null;
  const partial = registrations?.status !== plans?.status;
  return (
    <div className={`grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] ${partial ? "items-start" : ""}`}>
      <ChartPanel title={growth} description={c("Last 12 calendar months · Asia/Hebron", "آخر 12 شهرًا تقويميًا · توقيت الخليل")}>
        {registrations?.status === "ready" ? <RegistrationChart months={registrations.months} title={growth} />
          : analytics === null ? <ChartState kind="loading">{c("Loading company registrations…", "جارٍ تحميل تسجيل الشركات…")}</ChartState>
            : <ChartState kind="error">{c("Company registration analytics could not be loaded.", "تعذّر تحميل إحصاءات تسجيل الشركات.")}</ChartState>}
      </ChartPanel>
      <ChartPanel title={distribution} description={c("All companies by their current assignment", "جميع الشركات حسب الباقة المعيّنة حاليًا")}>
        {plans?.status === "ready" ? <AssignedPlansChart data={plans} title={distribution} />
          : analytics === null ? <ChartState kind="loading">{c("Loading assigned plans…", "جارٍ تحميل الباقات المعيّنة…")}</ChartState>
            : <ChartState kind="error">{c("Assigned plan analytics could not be loaded.", "تعذّر تحميل إحصاءات الباقات المعيّنة.")}</ChartState>}
      </ChartPanel>
    </div>
  );
}
