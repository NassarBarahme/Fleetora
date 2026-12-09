"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table } from "@/components/ui/table";
import { Toast } from "@/components/ui/toast";
import { PlatformShell } from "@/features/platform/platform-shell";
import { record } from "@/features/platform/platform-contract";
import { isPlanList, isPlanResult } from "@/features/plans/plan-contract";
import { formatDate, formatDateTime, formatRelativeAge } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";
import { useCompanyRequest } from "./company-client";
import { EXPIRY_WINDOWS, SORT_OPTIONS, filterRequest, parsePhase, parseSort, parseWindow, readFilters, writeFilters, type SubscriptionFilters } from "./company-filters";
import { COMPANY_STATUSES, companyPlanName, isCompany, isCompanyPage, type CompanyPage, type CompanyStatus } from "./company-contract";
import { companyErrors, companyStatuses, subscriptionPhases } from "./company-copy";
import { CompanyDialog } from "./company-dialog";
import { CompanyQuickActions } from "./company-quick-actions";
import { CompanyFields, basicCompanyInput } from "./company-fields";
import { usePlatformIdentity } from "./company-transitions";

const LIST = "/platform/companies";
const PAGE_SIZE = 25;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const isStatus = (value: string | null): value is CompanyStatus => COMPANY_STATUSES.some((status) => status === value);

/** UI-00 list page pattern for platform companies (OD-75): status tabs with server counts, search, plan filter. */
export function CompaniesList() {
  const { locale } = useLocale(), ar = locale === "ar", c = (en: string, arabic: string) => (ar ? arabic : en);
  const request = useCompanyRequest(true);
  const { identity, error: identityError } = usePlatformIdentity(request);
  const router = useRouter();
  const params = useSearchParams();
  const rawStatus = params.get("status");
  const status: CompanyStatus | "" = isStatus(rawStatus) ? rawStatus : "";
  const rawPlan = params.get("plan");
  const planId = rawPlan && uuid.test(rawPlan) ? rawPlan : "";
  // OD-95: subscription phase, expiry window, near plan limit and sort live in the URL like the other filters.
  const subscription = readFilters(params);
  const { phase, expires, near, sort } = subscription;
  // UX-01: the search draft stays local and never enters the URL.
  const searchState = useDebouncedSearch();
  const search = searchState.search;
  const [page, setPage] = useState({ key: "", value: 1 });
  const filterKey = `${status}|${planId}|${phase}|${expires}|${near}|${sort}|${search}`;
  if (page.key !== filterKey) setPage({ key: filterKey, value: 1 });
  const current = page.key === filterKey ? page.value : 1;
  const [reload, setReload] = useState(0);
  const [now] = useState(() => Date.now());
  const readKey = `${filterKey}|${current}|${reload}`;
  const [list, setList] = useState<{ key: string; data: CompanyPage | null; error: string } | null>(null);
  const ready = identity !== null;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void request({ action: "companies", page: current, pageSize: PAGE_SIZE, search, status, ...(planId ? { planId } : {}), ...filterRequest({ phase, expires, near, sort }) }).then((result) => {
      if (!active) return;
      if (result.status === "ready" && isCompanyPage(result.data)) setList({ key: readKey, data: result.data, error: "" });
      else setList({ key: readKey, data: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { active = false; };
  }, [ready, request, current, search, status, planId, phase, expires, near, sort, readKey]);
  const loaded = list?.key === readKey ? list : null;
  const counts = list?.data?.counts ?? null;

  const setUrl = (next: { status?: CompanyStatus | ""; plan?: string; subscription?: Partial<SubscriptionFilters> }) => {
    const url = new URL(window.location.href);
    for (const [key, value] of [["status", next.status ?? status], ["plan", next.plan ?? planId]] as const)
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    writeFilters(url, { ...subscription, ...next.subscription });
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  // UX-01 plan picker: server-side search over the catalogue (archived plans included: companies may keep them).
  const [plan, setPlan] = useState<ComboboxOption | null>(null);
  const resolved = useRef("");
  useEffect(() => {
    if (!ready || !planId || resolved.current === planId) return;
    resolved.current = planId;
    void request({ action: "plan", id: planId }).then((result) => {
      if (result.status === "ready" && isPlanResult(result.data))
        setPlan({ value: planId, label: ar ? result.data.plan.nameAr : result.data.plan.nameEn });
    });
  }, [ready, planId, request, ar]);
  const searchPlans = useCallback(async (query: string) => {
    const result = await request({ action: "plans", status: "ALL", ...(query.trim() ? { search: query.trim() } : {}) });
    if (result.status !== "ready" || !isPlanList(result.data)) throw new Error("Plans unavailable");
    return result.data.items.map((item) => ({ value: item.id, label: ar ? item.nameAr : item.nameEn }));
  }, [request, ar]);
  const filtered = Boolean(status || planId || search || phase || expires || near || sort);
  const clearFilters = () => { searchState.setText(""); setPlan(null); setUrl({ status: "", plan: "", subscription: { phase: "", expires: 0, near: false, sort: "" } }); };

  const [done, setDone] = useState<[string, string] | null>(null);
  const quickDone = (message: [string, string]) => { setDone(message); setReload((value) => value + 1); };
  const [create, setCreate] = useState(false), [busy, setBusy] = useState(false), [createError, setCreateError] = useState("");
  const [invitation, setInvitation] = useState<{ url?: string; delivery: string } | null>(null), [copied, setCopied] = useState(false);
  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget, input = new FormData(form);
    setBusy(true); setCreateError("");
    try {
      const result = await request({ action: "createCompany", ...basicCompanyInput(form), currency: input.get("currency"), adminName: input.get("adminName"), adminEmail: input.get("adminEmail") });
      if (result.status !== "ready" || !record(result.data) || !isCompany(result.data.company)) return setCreateError(String(result.status));
      if (["EMAIL", "MANUAL"].includes(String(result.data.delivery))) {
        setInvitation({ delivery: String(result.data.delivery), ...(typeof result.data.activationUrl === "string" ? { url: result.data.activationUrl } : {}) });
        setCopied(false);
      }
      form.reset();
      setCreate(false);
      setReload((value) => value + 1);
    } finally { setBusy(false); }
  }
  const statusLabel = (value: string) => c(...(companyStatuses[value] ?? [value, value]));
  const open = (id: string) => (event: MouseEvent<HTMLTableRowElement>) => {
    if (!(event.target instanceof Element) || event.target.closest("a,button,input,label,[role=menuitem]")) return;
    router.push(`${LIST}/${id}`);
  };
  const items = loaded?.data?.items ?? null;
  const total = loaded?.data?.total ?? 0;
  const first = (current - 1) * PAGE_SIZE + 1, last = (current - 1) * PAGE_SIZE + (items?.length ?? 0);

  return (
    <PlatformShell identity={identity}>
      <PageHeader as="h1" title={c("Companies", "الشركات")} hint={c("Registered delivery companies, their status and plan.", "شركات التوصيل المسجلة وحالتها وباقتها.")}
        primaryAction={ready ? <Button variant="primary" onClick={() => setCreate(true)}>{c("Create company", "إنشاء شركة")}</Button> : undefined}>
        {ready && <Button variant="outline" onClick={() => setReload((value) => value + 1)}>{c("Refresh", "تحديث")}</Button>}
      </PageHeader>
      {identityError && <ErrorState title={c(...(companyErrors[identityError] ?? companyErrors.unavailable))} />}
      <div aria-live="polite">{done && <div className="mb-4"><Toast onDismiss={() => setDone(null)} dismissLabel={c("Dismiss", "إغلاق")}>{c(done[0], done[1])}</Toast></div>}</div>
      {invitation && <section role="status" className="mb-4 space-y-3 rounded-lg border bg-surface p-4">
        <p>{invitation.delivery === "EMAIL" ? c("Activation invitation sent by email.", "أُرسلت دعوة التفعيل بالبريد الإلكتروني.") : c("Email is unavailable. Share the activation link securely with the primary admin.", "البريد غير متاح. شارك رابط التفعيل بأمان مع المدير الأساسي.")}</p>
        {invitation.url && <Button variant="outline" onClick={async () => {
          try { if (invitation.url) await navigator.clipboard.writeText(invitation.url); setCopied(true); } catch { setCreateError("unavailable"); }
        }}>{copied ? c("Copied", "تم النسخ") : c("Copy activation link", "نسخ رابط التفعيل")}</Button>}
      </section>}
      {ready && <>
        <nav aria-label={c("Company status", "حالة الشركة")} className="mb-4 min-w-0">
          <ul className="grid grid-cols-3 border-b sm:flex sm:gap-2">
            {(["", ...COMPANY_STATUSES] as const).map((item) => {
              const pressed = item === status;
              const count = counts ? counts[item || "ALL"] : null;
              return <li key={item || "all"} className="min-w-0">
                <button type="button" aria-pressed={pressed} onClick={() => setUrl({ status: item })}
                  className={cn("-mb-px flex min-h-12 w-full flex-col items-center justify-center gap-1 border-b-2 px-1 text-center text-xs leading-4 break-words sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm", focusRing,
                    pressed ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                  <span>{item ? statusLabel(item) : c("All", "الكل")}</span>
                  {count !== null && <span className={pill}>{count.toLocaleString("en")}</span>}
                </button>
              </li>;
            })}
          </ul>
        </nav>
        <div className="mb-4 grid min-w-0 gap-4 rounded-lg border bg-surface p-4 sm:grid-cols-2">
          <form noValidate role="search" className="min-w-0 space-y-2" onSubmit={(event) => { event.preventDefault(); searchState.apply(); }}>
            <Label htmlFor="company-search">{c("Search companies", "البحث عن الشركات")}</Label>
            <Input id="company-search" type="search" maxLength={100} value={searchState.text} onChange={(event) => searchState.setText(event.target.value)}
              placeholder={c("Search by company name or phone", "ابحث باسم الشركة أو الهاتف")} />
          </form>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="company-plan">{c("Plan", "الباقة")}</Label>
            <Combobox id="company-plan" label={c("Plan", "الباقة")} placeholder={c("All plans", "كل الباقات")} value={plan} locale={ar ? "ar" : "en"}
              onChange={(option) => { setPlan(option); resolved.current = option?.value ?? ""; setUrl({ plan: option?.value ?? "" }); }} search={searchPlans}
              messages={{ loading: c("Loading plans…", "جارٍ تحميل الباقات…"), empty: c("No plans match.", "لا توجد باقات مطابقة."), error: c("Plans could not be loaded.", "تعذّر تحميل الباقات.") }} />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="company-phase">{c("Subscription", "الاشتراك")}</Label>
            <Select id="company-phase" value={phase} onChange={(event) => setUrl({ subscription: { phase: parsePhase(event.target.value) } })}>
              <option value="">{c("Any subscription", "أي اشتراك")}</option>
              <option value="ACTIVE">{c("Active", "نشط")}</option>
              <option value="GRACE">{c(...subscriptionPhases.GRACE)}</option>
              <option value="READ_ONLY">{c(...subscriptionPhases.READ_ONLY)}</option>
            </Select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="company-expiry">{c("Subscription ends", "انتهاء الاشتراك")}</Label>
            <Select id="company-expiry" value={String(expires)} onChange={(event) => setUrl({ subscription: { expires: parseWindow(event.target.value) } })}>
              <option value="0">{c("Any time", "في أي وقت")}</option>
              {EXPIRY_WINDOWS.map((days) => <option key={days} value={days}>{c(`Within ${days} days`, `خلال ${days} يومًا`)}</option>)}
            </Select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="company-usage">{c("Plan usage", "استخدام الباقة")}</Label>
            <Select id="company-usage" value={near ? "1" : ""} onChange={(event) => setUrl({ subscription: { near: event.target.value === "1" } })}>
              <option value="">{c("Any usage", "أي استخدام")}</option>
              <option value="1">{c("Near a limit (90% or more)", "قريبة من حد (90% أو أكثر)")}</option>
            </Select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="company-sort">{c("Sort by", "الترتيب")}</Label>
            <Select id="company-sort" value={sort} onChange={(event) => setUrl({ subscription: { sort: parseSort(event.target.value) } })}>
              {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{c(option.label[0], option.label[1])}</option>)}
            </Select>
          </div>
          {filtered && <div className="sm:col-span-2"><Button variant="ghost" onClick={clearFilters}>{c("Clear filters", "مسح الفلاتر")}</Button></div>}
        </div>
      </>}
      {ready && !loaded && <LoadingState>{c("Loading companies…", "جارٍ تحميل الشركات…")}</LoadingState>}
      {loaded?.error && <ErrorState title={c("Companies could not be loaded", "تعذّر تحميل الشركات")} hint={c(...(companyErrors[loaded.error] ?? companyErrors.unavailable))}
        action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />}
      {items && !items.length && (filtered
        ? <EmptyState title={c("No companies match these filters.", "لا توجد شركات مطابقة لهذه الفلاتر.")} hint={c("Try another status, plan, subscription filter or search.", "جرّب حالة أو باقة أو فلتر اشتراك أو بحثًا آخر.")} action={<Button variant="outline" onClick={clearFilters}>{c("Clear filters", "مسح الفلاتر")}</Button>} />
        : <EmptyState title={c("No companies yet.", "لا توجد شركات بعد.")} hint={c("Create a company or wait for registrations to review.", "أنشئ شركة أو انتظر طلبات التسجيل لمراجعتها.")} action={<Button variant="outline" onClick={() => setCreate(true)}>{c("Create company", "إنشاء شركة")}</Button>} />)}
      {items && items.length > 0 && <>
        <Table aria-label={c("Companies", "الشركات")}>
          <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
            <tr>{[c("Company", "الشركة"), c("City", "المدينة"), c("Status", "الحالة"), c("Plan", "الباقة"), c("Subscription ends", "انتهاء الاشتراك"), c("Created", "تاريخ الإنشاء")].map((label) =>
              <th key={label} scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{label}</th>)}
              <th scope="col" className="px-4 py-3"><span className="sr-only">{c("Quick actions", "إجراءات سريعة")}</span></th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => <tr key={item.id} onClick={open(item.id)} className="cursor-pointer align-middle transition-colors hover:bg-muted/70 focus-within:bg-primary-subtle motion-reduce:transition-none">
              <td className="max-w-64 px-4 py-3 break-words">
                <Link href={`${LIST}/${item.id}`} className={cn("font-semibold text-brand-navy-hover underline-offset-4 hover:underline", focusRing)}>{item.name}</Link>
              </td>
              <td className="px-4 py-3">{item.city || "—"}</td>
              <td className="px-4 py-3"><StatusBadge value={item.status}>{statusLabel(item.status)}</StatusBadge></td>
              <td className="px-4 py-3 whitespace-nowrap">{item.platformPlan ? <>{companyPlanName(item.platformPlan, locale)} · <bdi className="tabular-nums">v{item.platformPlan.version}</bdi></> : "—"}
                {item.subscriptionPhase && item.subscriptionPhase !== "ACTIVE" && <StatusBadge value={item.subscriptionPhase} className="ms-2">{c(...subscriptionPhases[item.subscriptionPhase])}</StatusBadge>}</td>
              <td className="px-4 py-3 whitespace-nowrap">{item.subscriptionEndsOn ? <bdi>{formatDate(item.subscriptionEndsOn, locale)}</bdi> : <span className="text-muted-foreground">{c("No end date", "بلا تاريخ انتهاء")}</span>}</td>
              <td className="px-4 py-3 whitespace-nowrap">{item.createdAt ? <time dateTime={item.createdAt} title={formatDateTime(item.createdAt, locale)}>{formatRelativeAge(item.createdAt, now, locale)}</time> : "—"}</td>
              <td className="px-4 py-2 text-end"><CompanyQuickActions company={item} onDone={quickDone} /></td>
            </tr>)}
          </tbody>
        </Table>
        <nav aria-label={c("Pagination", "التنقل بين الصفحات")} className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
          <Button variant="outline" disabled={current === 1} onClick={() => setPage({ key: filterKey, value: current - 1 })}>{c("Previous", "السابق")}</Button>
          <span className="text-xs tabular-nums text-muted-foreground">{c(`Showing ${first}–${last} of ${total}`, `عرض ${first}–${last} من ${total}`)}</span>
          <Button variant="outline" disabled={!loaded?.data?.hasNext} onClick={() => setPage({ key: filterKey, value: current + 1 })}>{c("Next", "التالي")}</Button>
        </nav>
      </>}
      <CompanyDialog title={c("Create company", "إنشاء شركة")} description={c("The primary administrator activates their account using an email invitation.", "يُفعّل المدير الأساسي حسابه عبر دعوة بالبريد الإلكتروني.")}
        busy={busy} open={create} onOpenChange={(next) => { if (!busy) setCreate(next); }}>
        <form noValidate onSubmit={createCompany} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <CompanyFields />
            <div className="space-y-2">
              <Label htmlFor="company-currency">{c("Company currency", "عملة الشركة")}</Label>
              <Select id="company-currency" name="currency" defaultValue="ILS" className="h-10 w-full rounded-md border border-border bg-surface px-3">
                {["ILS", "USD", "EUR", "JOD"].map((currency) => <option key={currency}>{currency}</option>)}
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="primary-name">{c("Primary admin name", "اسم المدير الأساسي")}</Label>
              <Input id="primary-name" name="adminName" minLength={2} maxLength={120} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="primary-email">{c("Primary admin email", "بريد المدير الأساسي")}</Label>
              <Input id="primary-email" name="adminEmail" type="email" dir="ltr" maxLength={254} required />
            </div>
            <Button type="submit" variant="primary">{busy ? c("Creating…", "جارٍ الإنشاء…") : c("Create and send invitation", "إنشاء وإرسال الدعوة")}</Button>
          </fieldset>
          {createError && <p role="alert">{c(...(companyErrors[createError] ?? companyErrors.unavailable))}</p>}
        </form>
      </CompanyDialog>
    </PlatformShell>
  );
}
