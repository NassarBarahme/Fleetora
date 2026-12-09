"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { DateRangePicker } from "@/components/ui/date-picker";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Table } from "@/components/ui/table";
import { useCompanyRequest } from "@/features/companies/company-client";
import { isCompanyDetails, isCompanyPage } from "@/features/companies/company-contract";
import { companyErrors } from "@/features/companies/company-copy";
import { usePlatformIdentity } from "@/features/companies/company-transitions";
import { PlatformShell } from "@/features/platform/platform-shell";
import { BUSINESS_TIME_ZONE, formatDate, formatDateTime } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";
import { AUDIT_TYPES, isAuditActors, isAuditExport, isAuditPage, type AuditEntry, type AuditPage, type AuditType } from "./audit-contract";
import { downloadCsv } from "./audit-export";
import { AUDIT_TYPE_LABELS, auditSentence, limitLabel, limitValue, planChange, planLabel, statusChange, SYSTEM_ACTOR, type Copy } from "./audit-copy";

const PAGE_SIZE = 25;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const isDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
const isType = (value: string | null): value is AuditType => AUDIT_TYPES.some((type) => type === value);
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const linkClass = cn("font-semibold text-brand-navy-hover underline-offset-4 hover:underline", focusRing);

type Filters = { actor: string; type: AuditType | ""; company: string; from: string; to: string };

/** BR-053 / OD-79 / OD-80: the read-only platform audit log (List page pattern, OD-42). */
export function AuditLog() {
  const { locale } = useLocale(), ar = locale === "ar";
  const c = (en: string, arabic: string) => (ar ? arabic : en), pick = ([en, arabic]: Copy) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const { identity, error: identityError } = usePlatformIdentity(request);
  const ready = identity !== null;
  const params = useSearchParams();
  // Filters live in the URL (shareable); invalid values are ignored rather than sent.
  const filters: Filters = {
    actor: uuid.test(params.get("actor") ?? "") ? params.get("actor")! : "",
    type: isType(params.get("type")) ? (params.get("type") as AuditType) : "",
    company: uuid.test(params.get("company") ?? "") ? params.get("company")! : "",
    from: isDay(params.get("from")) ? params.get("from")! : "",
    to: isDay(params.get("to")) ? params.get("to")! : "",
  };
  // UX-01: the search draft stays local and never enters the URL.
  const searchState = useDebouncedSearch();
  const search = searchState.search;
  const filterKey = `${filters.actor}|${filters.type}|${filters.company}|${filters.from}|${filters.to}|${search}`;
  const [page, setPage] = useState({ key: "", value: 1 });
  if (page.key !== filterKey) setPage({ key: filterKey, value: 1 });
  const current = page.key === filterKey ? page.value : 1;
  const [reload, setReload] = useState(0);
  const readKey = `${filterKey}|${current}|${reload}`;
  const [list, setList] = useState<{ key: string; data: AuditPage | null; error: string } | null>(null);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void request({
      action: "audit", page: current, pageSize: PAGE_SIZE, search,
      ...Object.fromEntries(Object.entries({ actorId: filters.actor, type: filters.type, companyId: filters.company, from: filters.from, to: filters.to }).filter(([, value]) => value)),
    }).then((result) => {
      if (!active) return;
      if (result.status === "ready" && isAuditPage(result.data)) setList({ key: readKey, data: result.data, error: "" });
      else setList({ key: readKey, data: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { active = false; };
  }, [ready, request, readKey, current, search, filters.actor, filters.type, filters.company, filters.from, filters.to]);
  const loaded = list?.key === readKey ? list : null;
  // FR-PL-04: the export uses the filters currently applied, exactly as the list does.
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState<{ key: string; kind: "done" | "truncated" | "error"; count: number; total: number } | null>(null);
  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true); setExported(null);
    try {
      const result = await request({
        action: "auditExport", search,
        ...Object.fromEntries(Object.entries({ actorId: filters.actor, type: filters.type, companyId: filters.company, from: filters.from, to: filters.to }).filter(([, value]) => value)),
      });
      if (result.status !== "ready" || !isAuditExport(result.data)) { setExported({ key: filterKey, kind: "error", count: 0, total: 0 }); return; }
      downloadCsv(result.data.filename, result.data.csv);
      setExported({ key: filterKey, kind: result.data.truncated ? "truncated" : "done", count: result.data.rowCount, total: result.data.total });
    } finally { setExporting(false); }
  };

  const setUrl = (next: Partial<Filters>) => {
    const url = new URL(window.location.href);
    // Only the given keys change: the URL is the source of truth, so a stale render cannot drop another filter.
    for (const [key, value] of Object.entries(next))
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };

  // UX-01 pickers: server-side search; a URL id is labelled once from the server.
  const [actor, setActor] = useState<ComboboxOption | null>(null);
  const [company, setCompany] = useState<ComboboxOption | null>(null);
  const resolved = useRef({ actor: "", company: "" });
  useEffect(() => {
    if (!ready) return;
    if (filters.actor && resolved.current.actor !== filters.actor) {
      resolved.current.actor = filters.actor;
      void request({ action: "auditActors", id: filters.actor }).then((result) => {
        const found = result.status === "ready" && isAuditActors(result.data) ? result.data.items[0] : undefined;
        if (found) setActor({ value: found.id, label: found.name });
      });
    }
    if (filters.company && resolved.current.company !== filters.company) {
      resolved.current.company = filters.company;
      void request({ action: "company", id: filters.company }).then((result) => {
        if (result.status === "ready" && isCompanyDetails(result.data)) setCompany({ value: result.data.company.id, label: result.data.company.name });
      });
    }
  }, [ready, request, filters.actor, filters.company]);
  const searchActors = useCallback(async (query: string) => {
    const result = await request({ action: "auditActors", ...(query.trim() ? { search: query.trim() } : {}) });
    if (result.status !== "ready" || !isAuditActors(result.data)) throw new Error("Team unavailable");
    return result.data.items.map((item) => ({ value: item.id, label: item.name }));
  }, [request]);
  const searchCompanies = useCallback(async (query: string) => {
    const result = await request({ action: "companies", page: 1, pageSize: 20, search: query.trim(), status: "" });
    if (result.status !== "ready" || !isCompanyPage(result.data)) throw new Error("Companies unavailable");
    return result.data.items.map((item) => ({ value: item.id, label: item.name }));
  }, [request]);
  const [rangeKey, setRangeKey] = useState(0);
  const filtered = Boolean(filters.actor || filters.type || filters.company || filters.from || filters.to || search);
  const clearFilters = () => {
    searchState.setText(""); setActor(null); setCompany(null); resolved.current = { actor: "", company: "" };
    setRangeKey((value) => value + 1);
    setUrl({ actor: "", type: "", company: "", from: "", to: "" });
  };

  const [open, setOpen] = useState<{ key: string; index: number } | null>(null);
  const expanded = (index: number) => open?.key === readKey && open.index === index;
  const toggle = (index: number) => setOpen(expanded(index) ? null : { key: readKey, index });
  const items = loaded?.data?.items ?? null;
  const total = loaded?.data?.total ?? 0;
  const first = (current - 1) * PAGE_SIZE + 1, last = (current - 1) * PAGE_SIZE + (items?.length ?? 0);

  const when = (entry: AuditEntry) => <time dateTime={entry.at} className="whitespace-nowrap tabular-nums">{formatDateTime(entry.at, locale, BUSINESS_TIME_ZONE)}</time>;
  const who = (entry: AuditEntry) => entry.actor ? entry.actor.name ?? c("Former team member", "عضو سابق في الفريق") : pick(SYSTEM_ACTOR);
  const where = (entry: AuditEntry) => entry.company
    ? <Link href={`/platform/companies/${entry.company.id}?tab=history`} className={linkClass}>{entry.company.name ?? c("Company", "الشركة")}</Link>
    : <span className="text-muted-foreground">—</span>;
  const toggleButton = (index: number, controls: string) => (
    <Button variant="ghost" size="sm" aria-expanded={expanded(index)} aria-controls={controls} onClick={() => toggle(index)}>
      {expanded(index) ? c("Hide details", "إخفاء التفاصيل") : c("Show details", "عرض التفاصيل")}
    </Button>
  );

  return (
    <PlatformShell identity={identity}>
      <PageHeader as="h1" title={c("Audit log", "سجل التدقيق")}
        hint={c("Every platform team action, newest first. The log is read-only.", "كل إجراءات فريق المنصة، الأحدث أولًا. السجل للقراءة فقط.")}>
        {ready && <Button variant="outline" disabled={exporting} aria-busy={exporting} onClick={() => void exportCsv()}>{exporting ? c("Exporting…", "جارٍ التصدير…") : c("Export CSV", "تصدير CSV")}</Button>}
        {ready && <Button variant="outline" onClick={() => setReload((value) => value + 1)}>{c("Refresh", "تحديث")}</Button>}
      </PageHeader>
      <div aria-live="polite">
        {exported?.key === filterKey && exported.kind === "done" && <p role="status" className="mb-4 text-sm">{c(`Exported ${exported.count.toLocaleString("en")} events to CSV.`, `تم تصدير ${exported.count.toLocaleString("en")} حدثًا إلى ملف CSV.`)}</p>}
        {exported?.key === filterKey && exported.kind === "truncated" && <p role="status" className="mb-4 text-sm">{c(`Exported the newest ${exported.count.toLocaleString("en")} of ${exported.total.toLocaleString("en")} events. Narrow the filters to export the rest.`, `تم تصدير أحدث ${exported.count.toLocaleString("en")} من أصل ${exported.total.toLocaleString("en")} حدثًا. ضيّق الفلاتر لتصدير الباقي.`)}</p>}
        {exported?.key === filterKey && exported.kind === "error" && <p role="alert" className="mb-4 text-sm text-danger-foreground">{c("The export could not be created. Try again.", "تعذّر إنشاء ملف التصدير. حاول مرة أخرى.")}</p>}
      </div>
      {identityError && <ErrorState title={c(...(companyErrors[identityError] ?? companyErrors.unavailable))} />}
      {ready && (
        <section aria-label={c("Filters", "الفلاتر")} className="mb-4 grid min-w-0 gap-4 rounded-lg border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3">
          <form noValidate role="search" className="min-w-0 space-y-2" onSubmit={(event) => { event.preventDefault(); searchState.apply(); }}>
            <Label htmlFor="audit-search">{c("Search", "البحث")}</Label>
            <Input id="audit-search" type="search" maxLength={100} value={searchState.text} onChange={(event) => searchState.setText(event.target.value)}
              placeholder={c("Name, company, plan or reason", "اسم أو شركة أو باقة أو سبب")} />
          </form>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="audit-actor">{c("Team member", "عضو الفريق")}</Label>
            <Combobox id="audit-actor" label={c("Team member", "عضو الفريق")} placeholder={c("Anyone", "الجميع")} value={actor} locale={ar ? "ar" : "en"}
              onChange={(option) => { setActor(option); resolved.current.actor = option?.value ?? ""; setUrl({ actor: option?.value ?? "" }); }} search={searchActors}
              messages={{ loading: c("Loading team…", "جارٍ تحميل الفريق…"), empty: c("No team members match.", "لا يوجد أعضاء مطابقون."), error: c("The team could not be loaded.", "تعذّر تحميل الفريق.") }} />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="audit-type">{c("Action type", "نوع الإجراء")}</Label>
            <Select id="audit-type" value={filters.type} onChange={(event) => setUrl({ type: isType(event.target.value) ? event.target.value : "" })}>
              <option value="">{c("All actions", "كل الإجراءات")}</option>
              {AUDIT_TYPES.map((type) => <option key={type} value={type}>{pick(AUDIT_TYPE_LABELS[type])}</option>)}
            </Select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="audit-company">{c("Company", "الشركة")}</Label>
            <Combobox id="audit-company" label={c("Company", "الشركة")} placeholder={c("All companies", "كل الشركات")} value={company} locale={ar ? "ar" : "en"}
              onChange={(option) => { setCompany(option); resolved.current.company = option?.value ?? ""; setUrl({ company: option?.value ?? "" }); }} search={searchCompanies}
              messages={{ loading: c("Loading companies…", "جارٍ تحميل الشركات…"), empty: c("No companies match.", "لا توجد شركات مطابقة."), error: c("Companies could not be loaded.", "تعذّر تحميل الشركات.") }} />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="audit-period">{c("Date range", "الفترة")}</Label>
            <DateRangePicker key={rangeKey} id="audit-period" fromName="from" toName="to" defaultFrom={filters.from} defaultTo={filters.to}
              onValueChange={(from, to) => setUrl({ from, to })} />
          </div>
          {filtered && <div className="flex items-end"><Button variant="ghost" onClick={clearFilters}>{c("Clear filters", "مسح الفلاتر")}</Button></div>}
        </section>
      )}
      {ready && !loaded && <LoadingState>{c("Loading the audit log…", "جارٍ تحميل سجل التدقيق…")}</LoadingState>}
      {loaded?.error && <ErrorState title={c("The audit log could not be loaded", "تعذّر تحميل سجل التدقيق")} hint={c(...(companyErrors[loaded.error] ?? companyErrors.unavailable))}
        action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />}
      {items && !items.length && (filtered
        ? <EmptyState title={c("No events match these filters.", "لا توجد أحداث مطابقة لهذه الفلاتر.")} hint={c("Try another team member, action, company, date or search.", "جرّب عضوًا أو إجراءً أو شركة أو تاريخًا أو بحثًا آخر.")}
          action={<Button variant="outline" onClick={clearFilters}>{c("Clear filters", "مسح الفلاتر")}</Button>} />
        : <EmptyState title={c("No audit events yet.", "لا توجد أحداث في السجل بعد.")} hint={c("Platform team actions will appear here as they happen.", "ستظهر إجراءات فريق المنصة هنا عند حدوثها.")}
          action={<Button variant="outline" onClick={() => setReload((value) => value + 1)}>{c("Refresh", "تحديث")}</Button>} />)}
      {items && items.length > 0 && <>
        <div className="hidden md:block">
          <Table aria-label={c("Audit events", "أحداث السجل")}>
            <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
              <tr>
                {[c("When", "الوقت"), c("Who", "بواسطة"), c("What", "الإجراء"), c("Company", "الشركة"), c("Reason", "السبب")].map((label) =>
                  <th key={label} scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{label}</th>)}
                <th scope="col" className="px-4 py-3"><span className="sr-only">{c("Details", "التفاصيل")}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((entry, index) => [
                <tr key={`row-${index}`} className="align-top">
                  <td className="px-4 py-3">{when(entry)}</td>
                  <td className="px-4 py-3 break-words">{who(entry)}</td>
                  <td className="max-w-80 px-4 py-3 font-medium break-words">{auditSentence(entry, ar)}</td>
                  <td className="max-w-56 px-4 py-3 break-words">{where(entry)}</td>
                  <td className="max-w-64 px-4 py-3 break-words text-muted-foreground">{entry.reason ?? "—"}</td>
                  <td className="px-4 py-2 text-end">{toggleButton(index, `audit-row-${index}`)}</td>
                </tr>,
                expanded(index) && <tr key={`details-${index}`} id={`audit-row-${index}`} className="bg-muted/40">
                  <td colSpan={6} className="px-4 py-3"><AuditDetailsList entry={entry} who={who(entry)} /></td>
                </tr>,
              ])}
            </tbody>
          </Table>
        </div>
        <ul aria-label={c("Audit events", "أحداث السجل")} className="space-y-3 md:hidden">
          {items.map((entry, index) => <li key={index} className="min-w-0 rounded-lg border bg-surface p-4">
            <p className="font-semibold break-words">{auditSentence(entry, ar)}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">{c("Who", "بواسطة")}</dt><dd className="min-w-0 break-words">{who(entry)}</dd>
              <dt className="text-muted-foreground">{c("When", "الوقت")}</dt><dd>{when(entry)}</dd>
              <dt className="text-muted-foreground">{c("Company", "الشركة")}</dt><dd className="min-w-0 break-words">{where(entry)}</dd>
              {entry.reason && <><dt className="text-muted-foreground">{c("Reason", "السبب")}</dt><dd className="min-w-0 break-words">{entry.reason}</dd></>}
            </dl>
            <div className="mt-2">{toggleButton(index, `audit-card-${index}`)}</div>
            {expanded(index) && <div id={`audit-card-${index}`} className="mt-2 border-t pt-3"><AuditDetailsList entry={entry} who={who(entry)} /></div>}
          </li>)}
        </ul>
        <nav aria-label={c("Pagination", "التنقل بين الصفحات")} className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
          <Button variant="outline" disabled={current === 1} onClick={() => setPage({ key: filterKey, value: current - 1 })}>{c("Previous", "السابق")}</Button>
          <span className="text-xs tabular-nums text-muted-foreground">{c(`Showing ${first}–${last} of ${total}`, `عرض ${first}–${last} من ${total}`)}</span>
          <Button variant="outline" disabled={!loaded?.data?.hasNext} onClick={() => setPage({ key: filterKey, value: current + 1 })}>{c("Next", "التالي")}</Button>
        </nav>
      </>}
    </PlatformShell>
  );
}

/** Row details: labelled, human-readable fields only (no raw data or identifiers). */
function AuditDetailsList({ entry, who }: { entry: AuditEntry; who: string }) {
  const { locale } = useLocale(), ar = locale === "ar", c = (en: string, arabic: string) => (ar ? arabic : en);
  const d = entry.details;
  const date = (value: string) => <bdi>{formatDate(value, locale)}</bdi>;
  const rows: [string, ReactNode][] = [];
  if (d.status) rows.push([c("Status", "الحالة"), statusChange(d.status.from, d.status.to, ar)]);
  if (entry.action === "PLAN_ASSIGNED") rows.push([c("Plan", "الباقة"), planChange(d.previousPlan, d.plan, ar)]);
  else if (d.plan) rows.push([c("Plan", "الباقة"), planLabel(d.plan, ar)]);
  if (d.period) rows.push([c("Period", "الفترة"), <>{date(d.period.from)} – {d.period.to ? date(d.period.to) : c("No end date", "بلا تاريخ انتهاء")}</>]);
  if (d.limit) rows.push([c("Limit", "الحد"), limitLabel(d.limit.key, ar)]);
  if (d.limit && d.limit.value !== undefined) rows.push([c("New limit", "الحد الجديد"), limitValue(d.limit.value, ar)]);
  if (d.until !== undefined) rows.push([c("Until", "حتى"), d.until ? date(d.until) : c("No end date", "بلا تاريخ انتهاء")]);
  if (d.payment) rows.push([c("Amount", "المبلغ"), <bdi key="amount" dir="ltr" className="tabular-nums">{d.payment.amount} {d.payment.currency}</bdi>]);
  if (d.payment?.note) rows.push([c("Note", "ملاحظة"), d.payment.note]);
  if (d.member?.name) rows.push([c("Team member", "عضو الفريق"), d.member.name]);
  if (d.member?.email) rows.push([c("Email", "البريد الإلكتروني"), <bdi key="email" dir="ltr">{d.member.email}</bdi>]);
  if (d.graceDays) rows.push([c("Grace period", "فترة السماح"), <bdi key="grace" className="tabular-nums">{c(`${d.graceDays.from} → ${d.graceDays.to} days`, `${d.graceDays.from} ← ${d.graceDays.to} يومًا`)}</bdi>]);
  if (d.active !== undefined) rows.push([c("Access", "الوصول"), d.active ? c("Active", "نشط") : c("Inactive", "موقوف")]);
  if (entry.reason) rows.push([c("Reason", "السبب"), entry.reason]);
  rows.push([c("By", "بواسطة"), who], [c("Date", "التاريخ"), <bdi key="at">{formatDateTime(entry.at, locale, BUSINESS_TIME_ZONE)}</bdi>]);
  return (
    <dl aria-label={c("Event details", "تفاصيل الحدث")} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[9rem_1fr]">
      {rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
    </dl>
  );
}
