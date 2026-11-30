"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState, type MouseEvent } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { DateRangePicker } from "@/components/ui/date-picker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { BUSINESS_TIME_ZONE, formatDateTime, formatRelativeAge } from "@/lib/date-time";
import { formatTrackingNumber } from "@/lib/tracking-number";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useOperations } from "../use-operations";
import { displayCod } from "../money";
import type { BulkAssignmentResult, Data, Failure, Operation, ParcelRowActions, Row, Scope } from "../operations-contract";
import {
  PARCEL_LIST_STATUSES,
  bulkFailureMessages,
  countsQuery,
  listQuery,
  parcelListHref,
  readParcelListFilters,
  type ParcelListFilters,
  type ParcelListSort,
} from "../parcels-list";
import { stateLabels } from "../state-labels";
import { OperationsWorkspace, PageIntro, type Permissions } from "./operations-workspace";
import { ReadState, OperationDialog, StatusBadge, valueNumber, valueText, type Field } from "./operations-ui";
import { EntityCombobox } from "./entity-combobox";
import { ParcelStatusFilter } from "./parcel-status-filter";
import { assignmentFields, parcelFields, returnFields, statusChangeFields } from "./operation-forms";

const PATH = "/app/parcels";
type Dialog = {
  title: TranslationKey;
  operation: Operation;
  fields: Field[];
  description?: TranslationKey;
  confirmLabel?: TranslationKey;
  messages?: Partial<Record<Failure, TranslationKey>>;
};
type Selected = { revision: number; tracking: string };
type BulkOutcome = { succeeded: number; failed: number; results: (BulkAssignmentResult & { tracking: string })[] };

/** OD-26: Parcels is the full, filterable list of the company's parcels. */
export function ParcelsList() {
  return (
    <OperationsWorkspace>
      {(scope, permissions) => <ParcelsListContent scope={scope} permissions={permissions} />}
    </OperationsWorkspace>
  );
}

function ParcelsListContent({ scope, permissions }: { scope: Scope; permissions: Permissions }) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const filters = useMemo(() => readParcelListFilters(new URLSearchParams(params.toString())), [params]);
  // UX-01: search text updates results in place and never changes the URL while typing.
  // A deep-linked ?search= seeds it once; every other filter lives in the URL.
  const [initialSearch] = useState(() => (params.get("search") ?? "").trim());
  const searchState = useDebouncedSearch(initialSearch);
  const search = searchState.search;
  // A new search starts from the first page until the user pages again.
  const [pagedSearch, setPagedSearch] = useState(initialSearch);
  const effective = search === pagedSearch ? filters : { ...filters, page: 1 };
  const apply = useCallback(
    (next: Partial<ParcelListFilters>) => {
      setPagedSearch(search);
      window.history.pushState(null, "", parcelListHref(PATH, { ...readParcelListFilters(new URLSearchParams(window.location.search)), page: 1, ...next }, ""));
    },
    [search],
  );
  const list = useOperations(scope, { resource: "parcels", query: listQuery(effective, search) });
  const counts = useOperations(scope, { resource: "statusCounts", query: countsQuery(effective, search) });
  const refresh = () => {
    list.retry();
    counts.retry();
  };
  const listKey = JSON.stringify(listQuery(effective, search));
  const [selection, setSelection] = useState<{ key: string; items: Record<string, Selected> }>({ key: listKey, items: {} });
  const selected = selection.key === listKey ? selection.items : {};
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [saved, setSaved] = useState(false);
  const [bulk, setBulk] = useState<BulkOutcome | null>(null);
  const [now] = useState(() => Date.now());
  const countData = counts.result?.status === "ready" && counts.result.data.kind === "statusCounts" ? counts.result.data : null;
  const filtered = Boolean(search || filters.statuses.length || filters.merchantId || filters.workerId || filters.city || filters.from || filters.to);
  const openCreate = () => setDialog({
    title: "Create parcel",
    description: "Price is calculated from the merchant's plan and the destination zone.",
    operation: { resource: "parcels", action: "create" },
    fields: parcelFields(),
    messages: { conflict: "The price changed. Review the updated quote and save again." },
  });
  const clearFilters = () => {
    searchState.setText("");
    window.history.pushState(null, "", PATH);
  };
  const toggleSort = (sort: ParcelListSort) =>
    apply({ sort, direction: filters.sort === sort && filters.direction === "desc" ? "asc" : "desc" });

  function handleSaved(data: Data) {
    setDialog(null);
    if (data.kind === "bulkAssignment") {
      const tracking = (id: string) => selected[id]?.tracking ?? "";
      setBulk({ succeeded: data.succeeded, failed: data.failed, results: data.results.map((result) => ({ ...result, tracking: tracking(result.id) })) });
      setSelection({ key: listKey, items: {} });
      refresh();
      return;
    }
    if (data.kind === "saved" && data.id && dialog?.operation.action === "create" && dialog.operation.resource === "parcels") {
      router.push(`${PATH}/${data.id}`);
      return;
    }
    setSaved(true);
    refresh();
  }
  function rowMenu(row: Row, actions: ParcelRowActions | undefined) {
    if (!actions) return null;
    const revision = valueNumber(row, "revision");
    const tracking = formatTrackingNumber(valueText(row, "trackingNumber"));
    const items: { label: TranslationKey; run: () => void }[] = [];
    if (actions.transitions.length)
      items.push({ label: "Change status", run: () => setDialog({ title: "Change status", operation: { resource: "parcels", id: row.id, action: "transition", input: { revision } }, fields: statusChangeFields(actions.transitions) }) });
    if (actions.assign)
      items.push({ label: "Assign parcel", run: () => setDialog({ title: "Assign parcel", operation: { resource: "parcels", id: row.id, action: "assignment", input: { revision } }, fields: assignmentFields(typeof row.workerId === "string" ? row.workerId : null, valueText(row, "driverName")) }) });
    if (actions.startReturn)
      items.push({ label: "Initiate return", run: () => setDialog({ title: "Initiate return", description: "Explanation required for Other.", operation: { resource: "returns", action: "create", input: { parcelId: row.id, revision } }, fields: returnFields() }) });
    if (actions.advanceReturn)
      items.push({ label: "Continue return", run: () => router.push(`${PATH}/${row.id}`) });
    if (!items.length) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-10" aria-label={t("Parcel actions {tracking}", { tracking })}>
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
          {items.map((item) => (
            <DropdownMenuItem key={item.label} onSelect={item.run} className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              {t(item.label)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  const selectedIds = Object.keys(selected);
  return (
    <>
      <PageIntro title="Parcels">
        <Button variant="outline" onClick={refresh}>{t("Refresh")}</Button>
        {permissions.manageParcels && (
          <Button variant="primary" onClick={openCreate}>{t("Create parcel")}</Button>
        )}
      </PageIntro>
      {saved && <p role="status" className="mb-5 rounded-md border border-success-border bg-success-subtle p-3 text-sm">{t("Saved successfully.")}</p>}
      {bulk && <BulkResults outcome={bulk} onDismiss={() => setBulk(null)} />}

      <nav aria-label={t("Parcel status")} className="mb-4 min-w-0">
        <ul className="flex gap-1 overflow-x-auto border-b pb-px [scrollbar-width:thin]">
          {[null, ...PARCEL_LIST_STATUSES].map((status) => {
            const active = status === null ? filters.statuses.length === 0 : filters.statuses.length === 1 && filters.statuses[0] === status;
            const count = countData ? (status === null ? countData.total : countData.counts[status] ?? 0) : null;
            return (
              <li key={status ?? "all"} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => apply({ statuses: status === null ? [] : [status] })}
                  className={cn(
                    "-mb-px flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    active ? "border-brand-navy font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {status === null ? t("All") : t(stateLabels[status] ?? "Not recorded")}
                  {count !== null && <span className={cn("rounded-full px-2 text-xs tabular-nums", active ? "bg-primary-soft" : "bg-muted")}>{count.toLocaleString("en")}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <form noValidate role="search" className="mb-4 min-w-0 rounded-lg border bg-surface" onSubmit={(event) => { event.preventDefault(); searchState.apply(); }}>
        <div className="grid min-w-0 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="operation-search">{t("Search parcels")}</Label>
            <Input id="operation-search" name="search" type="search" maxLength={100} value={searchState.text}
              onChange={(event) => searchState.setText(event.target.value)} placeholder={t("Tracking, recipient, phone or order reference")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="filter-status">{t("Status")}</Label>
            <ParcelStatusFilter id="filter-status" value={filters.statuses} counts={countData?.counts ?? null} onChange={(statuses) => apply({ statuses })} />
          </div>
        </div>
        <details open={Boolean(filters.merchantId || filters.workerId || filters.city || filters.from || filters.to)} className="border-t">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{t("Advanced filters")}</summary>
          <div className="grid min-w-0 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <EntityCombobox scope={scope} kind="merchants" name="merchantId" label="Merchants" placeholder="Choose merchant" initialValue={filters.merchantId} onChange={(merchantId) => apply({ merchantId })} />
            <EntityCombobox scope={scope} kind="drivers" name="workerId" label="Drivers" placeholder="Choose driver" initialValue={filters.workerId} onChange={(workerId) => apply({ workerId })} />
            <EntityCombobox scope={scope} kind="cities" name="city" label="City / region" placeholder="Choose city / region" initialValue={filters.city} initialLabel={filters.city || undefined} onChange={(city) => apply({ city })} />
            <div className="space-y-2">
              <Label htmlFor="filter-period">{t("Date range")}</Label>
              <DateRangePicker id="filter-period" fromName="from" toName="to" defaultFrom={filters.from} defaultTo={filters.to} onValueChange={(from, to) => apply({ from, to })} />
            </div>
          </div>
        </details>
        {filtered && (
          <div className="flex flex-wrap items-center gap-2 border-t bg-muted/50 px-4 py-3">
            <Button variant="ghost" onClick={clearFilters}>{t("Clear filters")}</Button>
          </div>
        )}
      </form>

      {selectedIds.length > 0 && permissions.manageParcels && (
        <div role="region" aria-label={t("{count} selected", { count: selectedIds.length })} className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-primary-subtle px-4 py-3">
          <span className="text-sm font-semibold tabular-nums">{t("{count} selected", { count: selectedIds.length })}</span>
          <Button variant="outline" size="sm" onClick={() => setDialog({
            title: "Assign to driver",
            confirmLabel: "Assign parcels",
            operation: { resource: "parcels", action: "bulkAssignment", input: { items: selectedIds.map((id) => ({ id, revision: selected[id].revision })) } },
            fields: assignmentFields(),
          })}>{t("Assign to driver")}</Button>
          <Button variant="ghost" size="sm" onClick={() => setSelection({ key: listKey, items: {} })}>{t("Clear selection")}</Button>
        </div>
      )}

      <ReadState result={list.result} retry={list.retry}>
        {(data) => {
          if (data.kind !== "page") return null;
          const rows = data.data.items;
          if (!rows.length)
            return <EmptyState
              title={t(filtered ? "No records match these filters." : "No parcels yet.")}
              hint={t(filtered ? "Change the search or filters, or refresh the list." : "Parcels appear here once they are created.")}
              action={filtered ? <Button variant="outline" onClick={clearFilters}>{t("Clear filters")}</Button> : permissions.manageParcels ? <Button variant="outline" onClick={openCreate}>{t("Create parcel")}</Button>
                : <Button variant="outline" onClick={refresh}>{t("Refresh")}</Button>} />;
          const selectable = permissions.manageParcels;
          const allSelected = rows.every((row) => selected[row.id]);
          const setRows = (checked: boolean, targets: Row[]) => {
            const items = { ...selected };
            for (const row of targets)
              if (checked) items[row.id] = { revision: valueNumber(row, "revision"), tracking: formatTrackingNumber(valueText(row, "trackingNumber")) };
              else delete items[row.id];
            setSelection({ key: listKey, items });
          };
          const open = (event: MouseEvent<HTMLTableRowElement>, id: string) => {
            if (!(event.target instanceof Element) || event.target.closest("a,button,input,label,[role=menuitem]")) return;
            router.push(`${PATH}/${id}`);
          };
          const total = data.data.total;
          const first = (data.data.page - 1) * data.data.pageSize + 1;
          return (
            <>
              <Table aria-label={t("Parcels")}>
                <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
                  <tr>
                    {selectable && (
                      <th scope="col" className="w-10 px-4 py-3">
                        <input type="checkbox" className="size-4 accent-[var(--brand-navy)]" aria-label={t("Select all parcels on this page")}
                          checked={allSelected} onChange={(event) => setRows(event.target.checked, rows)} />
                      </th>
                    )}
                    <SortHeader label="Tracking" sort="trackingNumber" filters={filters} onSort={toggleSort} />
                    <th scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{t("Merchant")}</th>
                    <th scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{t("Recipient")}</th>
                    <SortHeader label="Destination" sort="city" filters={filters} onSort={toggleSort} />
                    <th scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{t("Driver")}</th>
                    <SortHeader label="Status" sort="status" filters={filters} onSort={toggleSort} />
                    <th scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{t("COD")}</th>
                    <SortHeader label="Age" sort="createdAt" filters={filters} onSort={toggleSort} />
                    <th scope="col" className="px-4 py-3"><span className="sr-only">{t("Actions")}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((row) => {
                    const tracking = formatTrackingNumber(valueText(row, "trackingNumber")) || "—";
                    return (
                      <tr key={row.id} onClick={(event) => open(event, row.id)}
                        className={cn("cursor-pointer align-middle transition-colors hover:bg-muted/70 focus-within:bg-primary-subtle motion-reduce:transition-none", selected[row.id] && "bg-primary-subtle")}>
                        {selectable && (
                          <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                            <input type="checkbox" className="size-4 accent-[var(--brand-navy)]" aria-label={t("Select parcel {tracking}", { tracking })}
                              checked={Boolean(selected[row.id])} onChange={(event) => setRows(event.target.checked, [row])} />
                          </td>
                        )}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <Link href={`${PATH}/${row.id}`} className="font-semibold text-brand-navy-hover hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                            <bdi dir="ltr" className="tabular-nums">{tracking}</bdi>
                          </Link>
                        </td>
                        <td className="max-w-48 px-4 py-3 break-words">{valueText(row, "merchantName") || "—"}</td>
                        <td className="max-w-56 px-4 py-3 break-words">
                          <p>{valueText(row, "recipientName") || "—"}</p>
                          <bdi dir="ltr" className="text-xs text-muted-foreground tabular-nums">{valueText(row, "recipientPhone")}</bdi>
                        </td>
                        <td className="max-w-40 px-4 py-3 break-words">{valueText(row, "city") || "—"}</td>
                        <td className="max-w-40 px-4 py-3 break-words">
                          {valueText(row, "driverName") || <span className="text-muted-foreground">{t("Unassigned")}</span>}
                        </td>
                        <td className="px-4 py-3"><StatusBadge value={valueText(row, "status")} /></td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {row.collectionRequired === false
                            ? <span className="text-muted-foreground">{t("No collection")}</span>
                            : <bdi dir="ltr" className="tabular-nums">{displayCod(valueText(row, "expectedCustomerTotal"), valueText(row, "currency"), locale)}</bdi>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <time dateTime={valueText(row, "createdAt")} title={formatDateTime(valueText(row, "createdAt"), locale, BUSINESS_TIME_ZONE)}>
                            {formatRelativeAge(valueText(row, "createdAt"), now, locale)}
                          </time>
                        </td>
                        <td className="px-2 py-2 text-end">{rowMenu(row, data.actions?.[row.id])}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
              {(data.data.page > 1 || data.data.hasNext || total !== undefined) && (
                <nav aria-label={t("Pagination")} className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
                  <Button variant="outline" disabled={data.data.page <= 1} onClick={() => apply({ ...filters, page: data.data.page - 1 })}>{t("Previous page")}</Button>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {total !== undefined
                      ? t("Showing {from}–{to} of {total}", { from: first.toLocaleString("en"), to: (first + rows.length - 1).toLocaleString("en"), total: total.toLocaleString("en") })
                      : `${t("Page")} ${data.data.page}`}
                  </span>
                  <Button variant="outline" disabled={!data.data.hasNext} onClick={() => apply({ ...filters, page: data.data.page + 1 })}>{t("Next page")}</Button>
                </nav>
              )}
            </>
          );
        }}
      </ReadState>
      {dialog && (
        <OperationDialog {...dialog} scope={scope}
          onClose={() => { setDialog(null); refresh(); }}
          onSaved={handleSaved}>
          {dialog.operation.action === "bulkAssignment" && (
            <p className="mb-5 text-sm leading-6 text-muted-foreground">
              {t("{count} parcels will be assigned to the selected driver. Each parcel is checked separately, so some may not be assigned.", { count: selectedIds.length })}
            </p>
          )}
        </OperationDialog>
      )}
    </>
  );
}

function SortHeader({ label, sort, filters, onSort }: { label: TranslationKey; sort: ParcelListSort; filters: ParcelListFilters; onSort: (sort: ParcelListSort) => void }) {
  const { t } = useLocale();
  const active = filters.sort === sort;
  const Icon = !active ? ChevronsUpDown : filters.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : "none"} className="px-2 py-2 text-start font-semibold whitespace-nowrap">
      <button type="button" onClick={() => onSort(sort)}
        className={cn("inline-flex min-h-10 items-center gap-1 rounded-sm px-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring", active && "text-foreground")}>
        {t(label)}
        <Icon aria-hidden="true" className="size-3.5" />
      </button>
    </th>
  );
}

/** BR-107: success count plus every failure with its reason; never a silent partial success. */
function BulkResults({ outcome, onDismiss }: { outcome: BulkOutcome; onDismiss: () => void }) {
  const { t } = useLocale();
  const failures = outcome.results.filter((result) => !result.ok);
  const total = outcome.results.length;
  return (
    <section role={failures.length ? "alert" : "status"}
      className={cn("mb-5 rounded-lg border p-4 text-sm", failures.length ? "border-warning-border bg-warning-background" : "border-success-border bg-success-subtle")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="font-semibold">{t("{succeeded} of {total} parcels assigned.", { succeeded: outcome.succeeded, total })}</p>
        <Button variant="ghost" size="sm" onClick={onDismiss}>{t("Dismiss results")}</Button>
      </div>
      {failures.length > 0 && (
        <>
          <p className="mt-2">{t("{failed} parcels were not assigned:", { failed: outcome.failed })}</p>
          <ul className="mt-2 space-y-1">
            {failures.map((failure) => (
              <li key={failure.id} className="flex flex-wrap gap-x-2">
                <bdi dir="ltr" className="font-semibold tabular-nums">{failure.tracking || "—"}</bdi>
                <span>{!failure.ok && t(bulkFailureMessages[failure.reason])}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
