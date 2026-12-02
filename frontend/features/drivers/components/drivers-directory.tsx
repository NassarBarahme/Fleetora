"use client";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { useLocale } from "@/lib/i18n";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";
import {
  DRIVER_LIST_GROUPS,
  isDriverListGroup,
  type DriverListGroup,
  type DriverRequest,
  type DriverScope,
} from "../drivers.types";
import { useDriverRead } from "../use-driver-read";
import { DriverCard, DriverCardSkeletons } from "./driver-card";
import { DriverDetails } from "./driver-details";
import { DriverEditor } from "./driver-editor";
import { DriverAccessDenied, DriverReadError } from "./driver-feedback";

const PAGE_SIZE = 20;
const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** UI-00 list page pattern for drivers with the OD-44 account-state tabs. */
export function DriversDirectory() {
  const { user } = useProtectedSession();
  if (!["COMPANY_ADMIN", "OPERATIONS"].includes(user.role) || !user.company || !user.orgId)
    return <DriverAccessDenied />;
  return (
    <DriverList
      key={`${user.id}:${user.orgId}`}
      scope={{ userId: user.id, companyId: user.orgId }}
      // OD-44/OD-38: the live presence badge is a Company Admin view only.
      showPresence={user.role === "COMPANY_ADMIN"}
    />
  );
}

function DriverList({ scope, showPresence }: { scope: DriverScope; showPresence: boolean }) {
  const { t } = useLocale();
  const params = useSearchParams();
  const raw = params.get("group");
  const group: DriverListGroup | null = isDriverListGroup(raw) ? raw : null;
  // UX-01: a deep-linked ?search= only seeds the field; typing never changes the URL.
  const [seed] = useState(() => (params.getAll("search").length === 1 ? (params.get("search") ?? "").trim().slice(0, 100) : ""));
  const searchState = useDebouncedSearch(seed);
  const search = searchState.search;
  const [page, setPage] = useState({ group, search, value: 1 });
  // A new search or tab returns to page 1, and an earlier page never comes back with it.
  if (page.group !== group || page.search !== search) setPage({ group, search, value: 1 });
  const current = page.group === group && page.search === search ? page.value : 1;
  const goTo = (value: number) => setPage({ group, search, value });

  const listRequest = useMemo<DriverRequest>(
    () => ({ kind: "list", query: { search, page: current, pageSize: PAGE_SIZE, ...(group ? { group } : {}) } }),
    [search, current, group],
  );
  const countsRequest = useMemo<DriverRequest>(() => ({ kind: "counts", search }), [search]);
  const list = useDriverRead(listRequest, scope);
  const counts = useDriverRead(countsRequest, scope);
  const countData = counts.result?.status === "counts" ? counts.result.data : null;
  const data = list.result?.status === "list" ? list.result.data : null;
  const refresh = () => {
    list.retry();
    counts.retry();
  };
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const choose = (next: DriverListGroup | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("group", next);
    else url.searchParams.delete("group");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl">
      <PageHeader
        title={t("Drivers")}
        hint={t("Find, add, and manage the delivery drivers in your company.")}
        primaryAction={
          <Button variant="primary" type="button" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {t("Add driver")}
          </Button>
        }
      >
        <Button type="button" variant="outline" disabled={!list.result} onClick={refresh}>
          {t("Refresh")}
        </Button>
      </PageHeader>
      <nav aria-label={t("driverPage.statusNav")} className="mb-4 min-w-0">
        <ul className="grid grid-cols-3 border-b sm:flex sm:gap-2">
          {([null, ...DRIVER_LIST_GROUPS] as const).map((item) => {
            const pressed = item === group;
            const count = countData ? (item ? countData.counts[item] : countData.total) : null;
            return (
              <li key={item ?? "all"} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => choose(item)}
                  className={cn(
                    "-mb-px flex min-h-12 w-full flex-col items-center justify-center gap-1 border-b-2 px-1 text-center text-xs leading-4 break-words sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
                    focusRing,
                    pressed ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{t(item ? `driverPage.tab.${item}` : "driverPage.tab.all")}</span>
                  {count !== null && <span className={pill}>{count.toLocaleString("en")}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <form
        noValidate
        role="search"
        className="mb-4 min-w-0 rounded-lg border bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          searchState.apply();
        }}
      >
        <Label htmlFor="driver-search">{t("driverPage.search")}</Label>
        <Input
          id="driver-search"
          name="search"
          type="search"
          maxLength={100}
          className="mt-2"
          value={searchState.text}
          onChange={(event) => searchState.setText(event.target.value)}
          placeholder={t("driverPage.searchPlaceholder")}
        />
      </form>

      {!list.result ? (
        <DriverCardSkeletons label={t("Loading drivers...")} />
      ) : !data ? (
        <DriverReadError status={list.result.status} retry={refresh} />
      ) : data.items.length === 0 ? (
        <div role="status">
          {search && current === 1 ? (
            <EmptyState
              title={t("driverPage.noMatch")}
              hint={t("driverPage.noMatchHint")}
              action={<Button variant="outline" onClick={() => searchState.setText("")}>{t("driverPage.clearSearch")}</Button>}
            />
          ) : current > 1 ? (
            <EmptyState
              title={t("driverPage.emptyPage")}
              hint={t("driverPage.emptyPageHint")}
              action={<Button variant="outline" onClick={() => goTo(1)}>{t("driverPage.firstPage")}</Button>}
            />
          ) : group ? (
            <EmptyState
              title={t(`driverPage.empty.${group}`)}
              hint={t("driverPage.empty.tabHint")}
              action={<Button variant="outline" onClick={() => choose(null)}>{t("driverPage.showAll")}</Button>}
            />
          ) : (
            <EmptyState
              title={t("driverPage.empty.all")}
              hint={t("driverPage.empty.allHint")}
              action={
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <Plus aria-hidden="true" />
                  {t("Add driver")}
                </Button>
              }
            />
          )}
        </div>
      ) : (
        <>
          <ul aria-label={t("driverPage.list")} className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.items.map((driver) => (
              <DriverCard key={driver.id} driver={driver} showPresence={showPresence} onSelect={() => setSelected(driver.id)} />
            ))}
          </ul>
          {(current > 1 || data.hasNext) && (
            <nav
              aria-label={t("driverPage.pagination")}
              className="mt-4 flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3"
            >
              <Button variant="outline" disabled={current === 1} onClick={() => goTo(current - 1)}>
                {t("driverPage.previous")}
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">{t("driverPage.page", { page: current })}</span>
              <Button variant="outline" disabled={!data.hasNext} onClick={() => goTo(current + 1)}>
                {t("driverPage.next")}
              </Button>
            </nav>
          )}
        </>
      )}
      {creating && (
        <DriverEditor
          driver={null}
          scope={scope}
          onClose={() => setCreating(false)}
          onSaved={(driver) => {
            setCreating(false);
            refresh();
            setSelected(driver.id);
          }}
        />
      )}
      {selected && <DriverDetails id={selected} scope={scope} onUpdated={refresh} onClose={() => setSelected(null)} />}
    </div>
  );
}
