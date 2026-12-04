"use client";
import { EmptyState } from "@/components/ui/empty-state";
import { DateTimePicker } from "@/components/ui/date-picker";
import { Select } from "@/components/ui/select";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { unstable_rethrow, useSearchParams } from "next/navigation";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table } from "@/components/ui/table";
import { formatCompactWindow } from "@/lib/date-time";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProtectedSession } from "@/features/auth/session/session-context";
import {
  EntityPicker,
  ErrorState,
} from "@/features/operations/components/operations-ui";
import { useLocale } from "@/lib/i18n";
import { withSessionLock } from "@/lib/auth/session-lock";
import { pickupsAction } from "./pickups.action";
import { readClient } from "@/lib/api/read.client";
import {
  isPickupStatus,
  type Pickup,
  type PickupOperation,
  type PickupResult,
  type PickupStatus,
  type Receipts,
  type Scope,
} from "./pickups.types";
import { formatPickupWindow } from "./pickup-format";
type Mode = "CONFIRM" | "PROPOSE" | "CANCEL" | "RECEIPTS" | "VIEW";
const control =
  "min-h-10 w-full rounded-md border bg-surface px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
function useCopy() {
  const { locale } = useLocale();
  return (en: string, ar: string) => (locale === "ar" ? ar : en);
}
function usePickups(scope: Scope, operation: Extract<PickupOperation, { action: "list" | "detail" | "counts" }>, version: number) {
  const key = JSON.stringify([scope, operation, version]);
  const [value, setValue] = useState<{
    key: string;
    result: PickupResult;
  } | null>(null);
  const pending = useRef<{ key: string; task: Promise<PickupResult> } | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    if (pending.current?.key !== key)
      pending.current = {
        key,
        task: readClient("pickups", scope, operation),
      };
    void pending.current.task
      .then((result) => {
        if (active)
          setValue((previous) =>
            previous?.key === key ? previous : { key, result },
          );
      })
      .catch((error) => {
        unstable_rethrow(error);
        if (active)
          setValue((previous) =>
            previous?.key === key
              ? previous
              : { key, result: { status: "unavailable" } },
          );
      });
    return () => {
      active = false;
    };
  }, [key, scope, operation]);
  return value?.key === key ? value.result : null;
}

function Status({ value }: { value: Pickup["status"] }) {
  const c = useCopy();
  const copy = {
    REQUESTED: c("Awaiting company review", "بانتظار مراجعة الشركة"),
    PROPOSED: c("Alternative window proposed", "موعد بديل مقترح"),
    CONFIRMED: c("Confirmed window", "موعد مؤكد"),
    RECEIVED: c("Receipt recorded", "سُجّل الاستلام"),
    CANCELLED: c("Cancelled", "ملغي"),
  };
  return <StatusBadge value={value}>{copy[value]}</StatusBadge>;
}
export function PickupsWorkspace() {
  const { user } = useProtectedSession();
  if (
    !["COMPANY_ADMIN", "OPERATIONS", "WAREHOUSE"].includes(user.role) ||
    !user.company ||
    !user.orgId
  )
    return <ErrorState status="forbidden" />;
  return (
    <PickupDirectory
      key={`${user.id}:${user.orgId}`}
      scope={{ userId: user.id, companyId: user.orgId }}
    />
  );
}
/** OD-42: one tab per status (CANCELLED only under All); the tab lives in the URL. */
const PICKUP_TABS: { status: PickupStatus | null; en: string; ar: string; emptyEn: string; emptyAr: string }[] = [
  { status: null, en: "All", ar: "الكل", emptyEn: "No pickup requests yet.", emptyAr: "لا توجد طلبات استلام بعد." },
  { status: "REQUESTED", en: "Needs review", ar: "بحاجة لمراجعة", emptyEn: "No pickups need review.", emptyAr: "لا توجد طلبات بحاجة لمراجعة." },
  { status: "PROPOSED", en: "Waiting for merchant", ar: "بانتظار التاجر", emptyEn: "No pickups are waiting for the merchant.", emptyAr: "لا توجد طلبات بانتظار رد التاجر." },
  { status: "CONFIRMED", en: "Scheduled", ar: "مجدول", emptyEn: "No scheduled pickups.", emptyAr: "لا توجد طلبات استلام مجدولة." },
  { status: "RECEIVED", en: "Completed", ar: "مكتمل", emptyEn: "No completed pickups.", emptyAr: "لا توجد طلبات استلام مكتملة." },
];
const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
function readStatus(params: URLSearchParams): PickupStatus | null {
  const value = params.get("status") ?? "";
  return isPickupStatus(value) ? value : null;
}
/** The most relevant window for the current stage: confirmed, else proposed, else preferred. */
function currentWindow(p: Pickup): [string | null, string | null] {
  if (p.confirmedFrom || p.confirmedTo) return [p.confirmedFrom, p.confirmedTo];
  if (p.proposedFrom || p.proposedTo) return [p.proposedFrom, p.proposedTo];
  return [p.preferredFrom, p.preferredTo];
}
type Opened = { id: string; mode: Mode };
function PickupDirectory({ scope }: { scope: Scope }) {
  const c = useCopy();
  const { locale } = useLocale();
  const params = useSearchParams();
  const status = readStatus(new URLSearchParams(params.toString()));
  // UX-01: the search draft stays local and never enters the URL.
  const searchState = useDebouncedSearch();
  const search = searchState.search;
  const [page, setPage] = useState({ status, search, value: 1 });
  const current = page.status === status && page.search === search ? page.value : 1;
  const goTo = (value: number) => setPage({ status, search, value });
  const [version, setVersion] = useState(0),
    [opened, setOpened] = useState<Opened | null>(null);
  const result = usePickups(scope, { action: "list", page: current, ...(status ? { status } : {}), ...(search ? { search } : {}) }, version);
  const counts = usePickups(scope, { action: "counts", ...(search ? { search } : {}) }, version);
  const countData = counts?.status === "counts" ? counts : null;
  const refresh = () => setVersion((v) => v + 1);
  const choose = (next: PickupStatus | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("status", next);
    else url.searchParams.delete("status");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  const tab = PICKUP_TABS.find((item) => item.status === status) ?? PICKUP_TABS[0];
  const empty = result?.status === "ready" && result.items.length === 0;
  const emptyFirstPage = empty && current === 1 && !status && !search;
  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl">
      <PageHeader
        title={c("Pickup requests", "طلبات الاستلام")}
        hint={c("Review merchant pickup times and record the parcels physically received.", "راجع أوقات الاستلام التي يطلبها التجار وسجّل الطرود التي استُلمت فعليًا.")}
      >
        {/* The empty state carries the only refresh when the list is empty. */}
        {!emptyFirstPage && <Button variant="outline" onClick={refresh}>{c("Refresh", "تحديث")}</Button>}
      </PageHeader>
      <nav aria-label={c("Pickup status", "حالة الاستلام")} className="mb-4 min-w-0">
        <ul className="grid grid-cols-5 border-b sm:flex sm:gap-2">
          {PICKUP_TABS.map((item) => {
            const pressed = item.status === status;
            const count = countData ? (item.status ? countData.counts[item.status] : countData.total) : null;
            return (
              <li key={item.status ?? "all"} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => choose(item.status)}
                  className={cn(
                    "-mb-px flex min-h-12 w-full flex-col items-center justify-center gap-1 border-b-2 px-1 text-center text-xs leading-4 break-words sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
                    focusRing,
                    pressed ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{c(item.en, item.ar)}</span>
                  {count !== null && <span className={pill}>{count.toLocaleString("en")}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <form noValidate role="search" className="mb-4 min-w-0 rounded-lg border bg-surface p-4" onSubmit={(event) => { event.preventDefault(); searchState.apply(); }}>
        <Label htmlFor="pickup-search">{c("Search pickups", "البحث في طلبات الاستلام")}</Label>
        <Input id="pickup-search" name="search" type="search" maxLength={100} className="mt-2" value={searchState.text}
          onChange={(event) => searchState.setText(event.target.value)}
          placeholder={c("Merchant name or pickup address", "اسم التاجر أو عنوان الاستلام")} />
      </form>
      {!result && <LoadingState>{c("Loading pickup requests…", "تحميل طلبات الاستلام…")}</LoadingState>}
      {result && result.status !== "ready" && (
        <ErrorState status={result.status === "detail" || result.status === "counts" ? "unavailable" : result.status} retry={refresh} />
      )}
      {result?.status === "ready" && result.items.length === 0 && (
        search && current === 1 ? (
          <EmptyState
            title={c("No pickups match this search.", "لا توجد طلبات استلام تطابق البحث.")}
            hint={c("Check the merchant name or address, or clear the search.", "تحقق من اسم التاجر أو العنوان، أو امسح البحث.")}
            action={<Button variant="outline" onClick={() => searchState.setText("")}>{c("Clear search", "مسح البحث")}</Button>}
          />
        ) : current > 1 ? (
          <EmptyState
            title={c("No pickup requests on this page.", "لا توجد طلبات استلام في هذه الصفحة.")}
            hint={c("Go back to the first page.", "ارجع إلى الصفحة الأولى.")}
            action={<Button variant="outline" onClick={() => goTo(1)}>{c("First page", "الصفحة الأولى")}</Button>}
          />
        ) : status ? (
          <EmptyState
            title={c(tab.emptyEn, tab.emptyAr)}
            hint={c("Other pickup requests are under the other tabs.", "طلبات الاستلام الأخرى في التبويبات الأخرى.")}
            action={<Button variant="outline" onClick={() => choose(null)}>{c("Show all pickups", "عرض كل الطلبات")}</Button>}
          />
        ) : (
          <EmptyState
            title={c(tab.emptyEn, tab.emptyAr)}
            hint={c("Pickup requests appear here when merchants send them.", "تظهر طلبات الاستلام هنا عندما يرسلها التجار.")}
            action={<Button variant="outline" onClick={refresh}>{c("Refresh", "تحديث")}</Button>}
          />
        )
      )}
      {result?.status === "ready" && result.items.length > 0 && (
        <Table aria-label={c("Pickup requests", "طلبات الاستلام")}>
          <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
            <tr>
              {[c("Merchant", "التاجر"), c("Parcels", "الطرود"), c("Pickup time", "وقت الاستلام"), c("Driver", "السائق"), c("Status", "الحالة")].map((label) => (
                <th key={label} scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{label}</th>
              ))}
              <th scope="col" className="px-4 py-3"><span className="sr-only">{c("Actions", "الإجراءات")}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {result.items.map((p) => {
              const [from, to] = currentWindow(p);
              const merchant = p.merchantName ?? c("Merchant", "التاجر");
              const primary: Mode | null = p.actions.receive ? "RECEIPTS" : p.actions.review && p.status === "REQUESTED" ? "CONFIRM" : null;
              const open = (event: MouseEvent<HTMLTableRowElement>) => {
                if (!(event.target instanceof Element) || event.target.closest("a,button,input,label")) return;
                setOpened({ id: p.id, mode: "VIEW" });
              };
              return (
                <tr key={p.id} onClick={open} className="cursor-pointer align-middle transition-colors hover:bg-muted/70 focus-within:bg-primary-subtle motion-reduce:transition-none">
                  <td className="max-w-56 px-4 py-3 break-words">
                    <button type="button" onClick={() => setOpened({ id: p.id, mode: "VIEW" })}
                      className={cn("text-start font-semibold text-brand-navy-hover hover:underline", focusRing)}>
                      {merchant}
                    </button>
                    <p className="text-xs text-muted-foreground">
                      {p.method === "COMPANY_PICKUP" ? c("Company pickup", "استلام الشركة") : c("Warehouse drop-off", "تسليم المستودع")}
                    </p>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{p.parcelCount.toLocaleString("en")}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <bdi dir="ltr" className="tabular-nums" title={formatPickupWindow(from, to, locale)}>
                      {formatCompactWindow(from, to, locale)}
                    </bdi>
                  </td>
                  <td className="max-w-40 px-4 py-3 break-words">
                    {p.driverName ?? <span className="text-muted-foreground">{c("Not assigned", "غير معيّن")}</span>}
                  </td>
                  <td className="px-4 py-3"><Status value={p.status} /></td>
                  <td className="px-2 py-2 text-end whitespace-nowrap">
                    {primary && (
                      <Button variant="outline" size="sm" onClick={() => setOpened({ id: p.id, mode: primary })}>
                        {primary === "RECEIPTS" ? c("Record receipt", "تسجيل الاستلام") : c("Review request", "مراجعة الطلب")}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {result?.status === "ready" && (current > 1 || result.hasNext) && (
        <nav aria-label={c("Pagination", "التنقل بين الصفحات")} className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
          <Button variant="outline" disabled={current === 1} onClick={() => goTo(current - 1)}>
            {c("Previous", "السابق")}
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">{c("Page", "صفحة")} {current}</span>
          <Button variant="outline" disabled={!result.hasNext} onClick={() => goTo(current + 1)}>
            {c("Next", "التالي")}
          </Button>
        </nav>
      )}
      {opened && (
        <PickupDialog
          key={opened.id}
          scope={scope}
          id={opened.id}
          initialMode={opened.mode}
          close={() => {
            setOpened(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
function PickupDialog({
  scope,
  id,
  initialMode,
  close,
}: {
  scope: Scope;
  id: string;
  initialMode: Mode;
  close(): void;
}) {
  const c = useCopy();
  const { user } = useProtectedSession();
  const warehouseOnly = user.role === "WAREHOUSE";
  const { locale } = useLocale();
  const ref = useRef<HTMLDialogElement>(null),
    locked = useRef(false);
  const [version, setVersion] = useState(0),
    [pending, setPending] = useState(false),
    [feedback, setFeedback] = useState<PickupResult | null>(null);
  const result = usePickups(scope, { action: "detail", id }, version);
  // OD-34: the window end must follow its start (both Hebron wall times).
  const [windowStart, setWindowStart] = useState("");
  const [mode, setMode] = useState<Exclude<Mode, "VIEW">>(
    initialMode !== "VIEW" ? initialMode : warehouseOnly ? "RECEIPTS" : "CONFIRM",
  );
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || result?.status !== "detail") return;
    const form = new FormData(event.currentTarget),
      pickup = result.pickup;
    const optional = (name: string) => {
      const value = String(form.get(name) ?? "").trim();
      return value || undefined;
    };
    let operation: PickupOperation;
    if (mode === "RECEIPTS") {
      const parcels: Receipts["parcels"] = [];
      for (const item of pickup.parcels ?? []) {
        const receipt = form.get(`receipt:${item.shipmentId}`);
        if (
          receipt === "RECEIVED" ||
          receipt === "MISSING" ||
          receipt === "DISCREPANT"
        )
          parcels.push({
            parcelId: item.shipmentId,
            receipt,
            notes: optional(`note:${item.shipmentId}`),
          });
      }
      if (!parcels.length) return;
      operation = {
        action: "receipts",
        id,
        input: { revision: pickup.revision, parcels },
      };
    } else {
      const toUtc = (name: string) => {
        const input = optional(name);
        return input ? new Date(input).toISOString() : undefined;
      };
      operation = {
        action: "review",
        id,
        input: {
          revision: pickup.revision,
          action: mode,
          ...(mode !== "CANCEL"
            ? { from: toUtc("from"), to: toUtc("to") }
            : {}),
          workerId: optional("workerId"),
          warehouseId: optional("warehouseId"),
          reason: optional("reason"),
        },
      };
    }
    locked.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const response = await withSessionLock(() =>
        pickupsAction(scope, operation),
      );
      setFeedback(response);
      if (response.status === "detail") setVersion((v) => v + 1);
    } catch (error) {
      unstable_rethrow(error);
      setFeedback({ status: "uncertain" });
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="pickup-dialog-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else close();
      }}
      onClose={() => {
        if (!pending) close();
      }}
      className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border bg-surface p-5 text-foreground shadow-lg backdrop:bg-sidebar-navy/50"
    >
      <div className="mb-5 flex items-start justify-between gap-3">
        <h2 id="pickup-dialog-title" className="text-xl font-semibold">
          {c("Review pickup request", "مراجعة طلب الاستلام")}
        </h2>
        <Button variant="outline" disabled={pending} onClick={close}>
          {c("Close", "إغلاق")}
        </Button>
      </div>
      {!result && <p role="status">{c("Loading…", "جارٍ التحميل…")}</p>}
      {result && result.status !== "detail" && result.status !== "ready" && result.status !== "counts" && (
        <ErrorState
          status={result.status}
          retry={() => setVersion((v) => v + 1)}
        />
      )}
      {result?.status === "detail" && (
        <>
          <Status value={result.pickup.status} />
          <p className="mt-4 font-medium">{result.pickup.pickupAddress}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {result.pickup.notes}
          </p>
          <dl className="my-5 grid gap-4 text-sm sm:grid-cols-2">
            {[
              [
                c("Preferred window", "الوقت المفضل"),
                result.pickup.preferredFrom,
                result.pickup.preferredTo,
              ],
              [
                c("Proposed window", "الوقت المقترح"),
                result.pickup.proposedFrom,
                result.pickup.proposedTo,
              ],
              [
                c("Confirmed window", "الوقت المؤكد"),
                result.pickup.confirmedFrom,
                result.pickup.confirmedTo,
              ],
            ].map(([label, from, to]) => (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd>{formatPickupWindow(from, to, locale)}</dd>
              </div>
            ))}
          </dl>
          <ul className="mb-5 space-y-2">
            {result.pickup.parcels?.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap justify-between gap-2 rounded-md border p-3 text-sm"
              >
                <Link
                  className="underline"
                  href={`/app/parcels/${p.shipmentId}`}
                >
                  {c("Parcel", "طرد")} <bdi>{p.shipmentId.slice(0, 8)}</bdi>
                </Link>
                <span>
                  {p.receipt === "PENDING"
                    ? c("Awaiting receipt", "بانتظار الاستلام")
                    : p.receipt === "RECEIVED"
                      ? c("Received", "مستلم")
                      : p.receipt === "MISSING"
                        ? c("Missing", "ناقص")
                        : c("Discrepancy", "اختلاف")}
                </span>
                {p.receiptNotes && <p>{p.receiptNotes}</p>}
              </li>
            ))}
          </ul>
          {feedback?.status === "detail" && (
            <p role="status" className="mb-4 rounded-md bg-success-subtle p-3">
              {c("Request updated.", "تم تحديث الطلب.")}
            </p>
          )}
          {feedback &&
            feedback.status !== "detail" &&
            feedback.status !== "ready" &&
            feedback.status !== "counts" && (
              <ErrorState status={feedback.status} refusal={feedback.refusal} />
            )}
          {!["RECEIVED", "CANCELLED"].includes(result.pickup.status) &&
            (!warehouseOnly || result.pickup.status === "CONFIRMED") && (
              <form noValidate onSubmit={submit} className="space-y-4">
                <div>
                  <Label htmlFor="pickup-action">
                    {c("Action", "الإجراء")}
                  </Label>
                  <Select
                    id="pickup-action"
                    className={control}
                    value={mode}
                    disabled={pending}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (
                        value === "CONFIRM" ||
                        value === "PROPOSE" ||
                        value === "CANCEL" ||
                        value === "RECEIPTS"
                      )
                        setMode(value);
                    }}
                  >
                    {!warehouseOnly && (
                      <option value="CONFIRM">
                        {c("Confirm a window", "تأكيد وقت")}
                      </option>
                    )}
                    {!warehouseOnly && (
                      <option value="PROPOSE">
                        {c("Propose another window", "اقتراح وقت بديل")}
                      </option>
                    )}
                    {result.pickup.status === "CONFIRMED" && (
                      <option value="RECEIPTS">
                        {c("Record physical receipt", "تسجيل الاستلام الفعلي")}
                      </option>
                    )}
                    {!warehouseOnly && (
                      <option value="CANCEL">
                        {c("Cancel request", "إلغاء الطلب")}
                      </option>
                    )}
                  </Select>
                </div>
                {mode === "RECEIPTS" ? (
                  <div className="space-y-3">
                    <p className="text-sm">
                      {c(
                        "Choose only the parcels you have physically checked. Missing and discrepant entries require notes.",
                        "حدد فقط الطرود التي تحققت منها فعليًا. يلزم توضيح للطرود الناقصة أو المختلفة.",
                      )}
                    </p>
                    {result.pickup.parcels
                      ?.filter((p) => p.receipt === "PENDING")
                      .map((p) => (
                        <ReceiptFields
                          key={p.id}
                          shipmentId={p.shipmentId}
                          pending={pending}
                        />
                      ))}
                  </div>
                ) : mode !== "CANCEL" ? (
                  <>
                    <div className="grid gap-3">
                      <div>
                        <Label htmlFor="pickup-from">
                          {c("Window start", "بداية الوقت")}
                        </Label>
                        <DateTimePicker
                          id="pickup-from"
                          name="from"
                          required
                          disabled={pending}
                          onValueChange={setWindowStart}
                        />
                      </div>
                      <div>
                        <Label htmlFor="pickup-to">
                          {c("Window end", "نهاية الوقت")}
                        </Label>
                        <DateTimePicker
                          id="pickup-to"
                          name="to"
                          required
                          disabled={pending}
                          after={windowStart}
                        />
                      </div>
                    </div>
                    {/* Drop-offs come to the warehouse; no driver is dispatched. */}
                    {result.pickup.method !== "WAREHOUSE_DROPOFF" && (
                      <EntityPicker
                        scope={scope}
                        field={{
                          name: "workerId",
                          label: "Drivers",
                          lookup: "drivers",
                          lookupQuery: { active: "true" },
                        }}
                      />
                    )}
                  </>
                ) : (
                  <div>
                    <Label htmlFor="pickup-reason">
                      {c("Cancellation reason", "سبب الإلغاء")}
                    </Label>
                    <Input
                      id="pickup-reason"
                      name="reason"
                      required
                      maxLength={500}
                      disabled={pending}
                    />
                  </div>
                )}
                <Button type="submit" disabled={pending}>
                  {pending
                    ? c("Saving…", "جارٍ الحفظ…")
                    : c("Save reviewed action", "حفظ الإجراء المراجع")}
                </Button>
              </form>
            )}
        </>
      )}
    </dialog>
  );
}
function ReceiptFields({
  shipmentId,
  pending,
}: {
  shipmentId: string;
  pending: boolean;
}) {
  const c = useCopy();
  const [receipt, setReceipt] = useState("");
  return (
    <fieldset disabled={pending} className="space-y-2 rounded-md border p-3">
      <legend className="text-sm">
        <bdi>{shipmentId.slice(0, 8)}</bdi>
      </legend>
      <Label htmlFor={`receipt-${shipmentId}`}>
        {c("Receipt result", "نتيجة الاستلام")}
      </Label>
      <Select
        id={`receipt-${shipmentId}`}
        name={`receipt:${shipmentId}`}
        className={control}
        value={receipt}
        onChange={(event) => setReceipt(event.target.value)}
      >
        <option value="">{c("Not reviewed", "لم يُراجع")}</option>
        <option value="RECEIVED">
          {c("Physically received", "استُلم فعليًا")}
        </option>
        <option value="MISSING">{c("Missing", "ناقص")}</option>
        <option value="DISCREPANT">
          {c("Received with discrepancy", "استُلم مع اختلاف")}
        </option>
      </Select>
      <Label htmlFor={`note-${shipmentId}`}>
        {c("Receipt notes", "ملاحظات الاستلام")}
      </Label>
      <Input
        id={`note-${shipmentId}`}
        name={`note:${shipmentId}`}
        required={receipt === "MISSING" || receipt === "DISCREPANT"}
        maxLength={500}
      />
    </fieldset>
  );
}
