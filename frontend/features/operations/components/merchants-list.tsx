"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table } from "@/components/ui/table";
import { useLocale } from "@/lib/i18n";
import { formatPhoneDisplay } from "@/lib/phone";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";
import { displayCod } from "../money";
import { isMerchantListGroup, MERCHANT_LIST_GROUPS, type MerchantListGroup, type MerchantRowActions, type Row, type Scope } from "../operations-contract";
import { useOperations } from "../use-operations";
import { ErrorState, valueText } from "./operations-ui";
import { OperationsWorkspace, type Permissions } from "./operations-workspace";

const LIST = "/app/merchants";
const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** UI-00 list page pattern for business merchants with the OD-43 tabs. */
export function MerchantsList() {
  return <OperationsWorkspace>
    {(scope, permissions) => <Merchants key={`${scope.userId}:${scope.companyId}`} scope={scope} permissions={permissions} />}
  </OperationsWorkspace>;
}

function Merchants({ scope, permissions }: { scope: Scope; permissions: Permissions }) {
  const { t } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get("group");
  const group: MerchantListGroup | null = isMerchantListGroup(raw) ? raw : null;
  // UX-01: the search draft stays local and never enters the URL.
  const searchState = useDebouncedSearch();
  const search = searchState.search;
  const [page, setPage] = useState({ group, search, value: 1 });
  // A new search or tab returns to page 1, and an earlier page never comes back with it.
  if (page.group !== group || page.search !== search) setPage({ group, search, value: 1 });
  const current = page.group === group && page.search === search ? page.value : 1;
  const goTo = (value: number) => setPage({ group, search, value });
  const list = useOperations(scope, { resource: "merchants", query: { page: String(current), pageSize: "25", ...(group ? { group } : {}), ...(search ? { search } : {}) } });
  const counts = useOperations(scope, { resource: "merchantCounts", query: search ? { search } : {} });
  const countData = counts.result?.status === "ready" && counts.result.data.kind === "merchantCounts" ? counts.result.data : null;
  const refresh = () => { list.retry(); counts.retry(); };
  const choose = (next: MerchantListGroup | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("group", next);
    else url.searchParams.delete("group");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  const ready = list.result?.status === "ready" && list.result.data.kind === "page" ? list.result.data : null;
  const items = ready && ready.kind === "page" ? ready.data.items : null;
  const actions = ready && ready.kind === "page" ? ready.merchantActions ?? {} : {};
  const showFees = items?.some((row) => typeof row.deliveryFee === "string") ?? false;
  const empty = items !== null && items.length === 0;
  const emptyFirstPage = empty && current === 1 && !group && !search;
  // The empty state carries the only refresh when it offers Refresh.
  const emptyOffersRefresh = emptyFirstPage && !permissions.manageMerchants;

  const open = (row: Row) => (event: MouseEvent<HTMLTableRowElement>) => {
    if (!(event.target instanceof Element) || event.target.closest("a,button,input,label,[role=menuitem]")) return;
    router.push(`${LIST}/${row.id}`);
  };

  return <div className="mx-auto w-full min-w-0 max-w-6xl">
    <PageHeader title={t("merchantPage.title")} hint={t("merchantPage.hint")}
      primaryAction={permissions.manageMerchants ? <Button asChild variant="primary"><Link href={`${LIST}/new`}>{t("merchantPage.create")}</Link></Button> : undefined}>
      {!emptyOffersRefresh && <Button variant="outline" onClick={refresh}>{t("merchantPage.refresh")}</Button>}
    </PageHeader>
    <nav aria-label={t("merchantPage.statusNav")} className="mb-4 min-w-0">
      <ul className="grid grid-cols-3 border-b sm:flex sm:gap-2">
        {([null, ...MERCHANT_LIST_GROUPS] as const).map((item) => {
          const pressed = item === group;
          const count = countData ? (item ? countData.counts[item] : countData.total) : null;
          return <li key={item ?? "all"} className="min-w-0">
            <button type="button" aria-pressed={pressed} onClick={() => choose(item)}
              className={cn("-mb-px flex min-h-12 w-full flex-col items-center justify-center gap-1 border-b-2 px-1 text-center text-xs leading-4 break-words sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm", focusRing,
                pressed ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
              <span>{t(item ? `merchantPage.tab.${item}` : "merchantPage.tab.all")}</span>
              {count !== null && <span className={pill}>{count.toLocaleString("en")}</span>}
            </button>
          </li>;
        })}
      </ul>
    </nav>
    <form noValidate role="search" className="mb-4 min-w-0 rounded-lg border bg-surface p-4" onSubmit={(event) => { event.preventDefault(); searchState.apply(); }}>
      <Label htmlFor="merchant-search">{t("merchantPage.search")}</Label>
      <Input id="merchant-search" name="search" type="search" maxLength={100} className="mt-2" value={searchState.text}
        onChange={(event) => searchState.setText(event.target.value)} placeholder={t("merchantPage.searchPlaceholder")} />
    </form>
    {!list.result && <LoadingState>{t("merchantPage.loading")}</LoadingState>}
    {list.result && list.result.status !== "ready" && <ErrorState status={list.result.status} retry={refresh} />}
    {list.result?.status === "ready" && !items && <ErrorState status="unavailable" retry={refresh} />}
    {empty && <div role="status">
      {search && current === 1 ? (
        <EmptyState title={t("merchantPage.noMatch")} hint={t("merchantPage.noMatchHint")}
          action={<Button variant="outline" onClick={() => searchState.setText("")}>{t("merchantPage.clearSearch")}</Button>} />
      ) : current > 1 ? (
        <EmptyState title={t("merchantPage.emptyPage")} hint={t("merchantPage.emptyPageHint")}
          action={<Button variant="outline" onClick={() => goTo(1)}>{t("merchantPage.firstPage")}</Button>} />
      ) : group ? (
        <EmptyState title={t(`merchantPage.empty.${group}`)} hint={t("merchantPage.empty.tabHint")}
          action={<Button variant="outline" onClick={() => choose(null)}>{t("merchantPage.showAll")}</Button>} />
      ) : permissions.manageMerchants ? (
        <EmptyState title={t("merchantPage.empty.all")} hint={t("merchantPage.empty.allHint")}
          action={<Button asChild variant="outline"><Link href={`${LIST}/new`}>{t("merchantPage.create")}</Link></Button>} />
      ) : (
        <EmptyState title={t("merchantPage.empty.all")} hint={t("merchantPage.empty.allHintReadOnly")}
          action={<Button variant="outline" onClick={refresh}>{t("merchantPage.refresh")}</Button>} />
      )}
    </div>}
    {items && items.length > 0 && <Table aria-label={t("merchantPage.table")}>
      <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
        <tr>
          {[t("merchantPage.col.merchant"), t("merchantPage.col.contact"), t("merchantPage.col.locality"), ...(showFees ? [t("merchantPage.col.fee")] : []), t("merchantPage.col.status")].map((label) =>
            <th key={label} scope="col" className="px-4 py-3 text-start font-semibold whitespace-nowrap">{label}</th>)}
          <th scope="col" className="px-4 py-3"><span className="sr-only">{t("merchantPage.col.actions")}</span></th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {items.map((row) => {
          const name = valueText(row, "name");
          const allowed: MerchantRowActions = actions[row.id] ?? { edit: false, inviteOwner: false };
          const status = isMerchantListGroup(row.listStatus) ? row.listStatus : null;
          return <tr key={row.id} onClick={open(row)} className="cursor-pointer align-middle transition-colors hover:bg-muted/70 focus-within:bg-primary-subtle motion-reduce:transition-none">
            <td className="max-w-64 px-4 py-3 break-words">
              <Link href={`${LIST}/${row.id}`} className={cn("font-semibold text-brand-navy-hover underline-offset-4 hover:underline", focusRing)}>{name}</Link>
              <p className="text-xs text-muted-foreground">{valueText(row, "pickupAddress")}</p>
            </td>
            <td className="max-w-48 px-4 py-3 break-words">
              <p>{valueText(row, "contactName")}</p>
              <bdi dir="ltr" className="text-xs tabular-nums text-muted-foreground">{formatPhoneDisplay(typeof row.phone === "string" ? row.phone : null)}</bdi>
            </td>
            <td className="px-4 py-3">{typeof row.pickupLocality === "string" && row.pickupLocality ? row.pickupLocality : valueText(row, "city")}</td>
            {showFees && <td className="px-4 py-3 whitespace-nowrap tabular-nums">
              {typeof row.deliveryFee === "string" && typeof row.currency === "string" ? displayCod(row.deliveryFee, row.currency, "en") : "—"}
            </td>}
            <td className="px-4 py-3">{status && <StatusBadge value={status}>{t(`merchantPage.tab.${status}`)}</StatusBadge>}</td>
            <td className="px-2 py-2 text-end whitespace-nowrap">
              {(allowed.edit || allowed.inviteOwner) && <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="min-h-10 min-w-10" aria-label={t("merchantPage.rowActions", { name })}>
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {allowed.edit && <DropdownMenuItem asChild className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary">
                    <Link href={`${LIST}/${row.id}/edit`}>{t("merchantPage.edit")}</Link>
                  </DropdownMenuItem>}
                  {allowed.inviteOwner && <DropdownMenuItem asChild className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary">
                    <Link href={`${LIST}/${row.id}?tab=access`}>{t("merchantPage.inviteOwner")}</Link>
                  </DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>}
            </td>
          </tr>;
        })}
      </tbody>
    </Table>}
    {ready && ready.kind === "page" && items && items.length > 0 && (current > 1 || ready.data.hasNext) &&
      <nav aria-label={t("merchantPage.pagination")} className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
        <Button variant="outline" disabled={current === 1} onClick={() => goTo(current - 1)}>{t("merchantPage.previous")}</Button>
        <span className="text-xs tabular-nums text-muted-foreground">{t("merchantPage.page", { page: current })}</span>
        <Button variant="outline" disabled={!ready.data.hasNext} onClick={() => goTo(current + 1)}>{t("merchantPage.next")}</Button>
      </nav>}
    {permissions.manageMerchants && <p className="mt-5 text-xs">
      <Link href={`${LIST}/accounts`} className="text-brand-navy-hover underline underline-offset-4">{t("merchantPage.accounts")}</Link>
    </p>}
  </div>;
}
