"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateRangePicker } from "@/components/ui/date-picker";
import {
  BUSINESS_TIME_ZONE,
  businessToday,
  formatDate,
  formatDateTime,
  formatRelativeAge,
} from "@/lib/date-time";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { useLocale } from "@/lib/i18n";
import { useOperations } from "../use-operations";
import type { Scope } from "../operations-contract";
import { todayRanges } from "../today-work";
import { OperationsWorkspace, type Permissions } from "./operations-workspace";
import { OperationDialog, ReadState } from "./operations-ui";
import { EntityCombobox } from "./entity-combobox";
import { parcelFields } from "./operation-forms";
import { Attention, Pipeline, Activity } from "./today-work-sections";

export function OperationsDashboard({
  query,
}: {
  query: Record<string, string>;
}) {
  return (
    <OperationsWorkspace>
      {(scope, permissions) => (
        <Dashboard
          key={JSON.stringify([scope, query])}
          scope={scope}
          permissions={permissions}
          query={query}
        />
      )}
    </OperationsWorkspace>
  );
}
function Dashboard({
  scope,
  permissions,
  query,
}: {
  scope: Scope;
  permissions: Permissions;
  query: Record<string, string>;
}) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const searchState = useDebouncedSearch(query.search ?? "");
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const key of ["merchantId", "workerId", "city", "from", "to"])
      if (query[key]) initial[key] = query[key];
    return initial;
  });
  const [custom, setCustom] = useState(Boolean(query.from || query.to));
  const [important, setImportant] = useState(false);
  const [create, setCreate] = useState(false);
  const [filterReset, setFilterReset] = useState(0);
  const dashboard = useOperations(scope, {
    resource: "dashboard",
    query: {
      ...filters,
      ...(searchState.search ? { search: searchState.search } : {}),
      ...(important ? { importantOnly: "true" } : {}),
    },
  });
  const apply = (next: Record<string, string>) =>
    setFilters((current) => ({ ...current, ...next }));
  const count = ["merchantId", "workerId", "city"].filter(
    (key) => filters[key],
  ).length;
  const filtered =
    Object.values(filters).some(Boolean) || Boolean(searchState.search);
  const clear = () => {
    setFilters({});
    setCustom(false);
    setFilterReset((value) => value + 1);
    searchState.setText("");
  };
  const newParcel = permissions.manageParcels ? (
    <Button variant="primary" onClick={() => setCreate(true)}>
      {t("+ New parcel")}
    </Button>
  ) : undefined;
  return (
    <>
      <PageHeader
        title={t("Today's work")}
        primaryAction={newParcel}
        hint={
          <>
            <time dir="ltr" dateTime={businessToday(new Date(now))}>
              {formatDate(businessToday(new Date(now)), locale)}
            </time>
            <span className="mx-2" aria-hidden="true">
              ·
            </span>
            {t("Last updated")}{" "}
            {dashboard.result?.status === "ready" && dashboard.receivedAt ? (
              <time
                dir="ltr"
                dateTime={new Date(dashboard.receivedAt).toISOString()}
                title={formatDateTime(
                  new Date(dashboard.receivedAt).toISOString(),
                  locale,
                  BUSINESS_TIME_ZONE,
                )}
              >
                {formatRelativeAge(
                  new Date(dashboard.receivedAt).toISOString(),
                  now,
                  locale,
                )}
              </time>
            ) : (
              t("Updating…")
            )}
          </>
        }
      >
        <Button variant="ghost" onClick={dashboard.retry}>
          <RefreshCw aria-hidden="true" className="size-4" />
          {t("Refresh")}
        </Button>
      </PageHeader>
      <form
        noValidate
        role="search"
        className="mb-6 min-w-0 rounded-lg border bg-surface"
        onSubmit={(event) => {
          event.preventDefault();
          searchState.apply();
        }}
      >
        <div className="space-y-4 p-4">
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={t("Date range")}
          >
            {todayRanges(new Date(now)).map((range) => (
              <Button
                key={range.key}
                variant="outline"
                aria-pressed={
                  !custom &&
                  filters.from === range.from &&
                  filters.to === range.to
                }
                onClick={() => {
                  setCustom(false);
                  apply({ from: range.from, to: range.to });
                }}
              >
                {t(range.key)}
              </Button>
            ))}
            <Button
              variant="outline"
              aria-pressed={custom}
              onClick={() => setCustom(true)}
            >
              {t("Custom")}
            </Button>
            {(filters.from || filters.to) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setCustom(false);
                  apply({ from: "", to: "" });
                }}
              >
                {t("Clear date range")}
              </Button>
            )}
          </div>
          {custom && (
            <div className="space-y-2">
              <Label htmlFor="today-period">{t("Date range")}</Label>
              <DateRangePicker
                id="today-period"
                fromName="from"
                toName="to"
                defaultFrom={filters.from ?? ""}
                defaultTo={filters.to ?? ""}
                onValueChange={(from, to) => apply({ from, to })}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="operation-search">{t("Search parcels")}</Label>
            <Input
              id="operation-search"
              type="search"
              maxLength={100}
              value={searchState.text}
              onChange={(event) => searchState.setText(event.target.value)}
              placeholder={t("Tracking, recipient, phone or order reference")}
            />
          </div>
        </div>
        <details className="border-t">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
            {t("Filters ({count})", { count })}
          </summary>
          <div className="grid min-w-0 gap-4 p-4 sm:grid-cols-3">
            <EntityCombobox
              key={`merchant:${filterReset}`}
              scope={scope}
              kind="merchants"
              name="merchantId"
              label="Merchants"
              placeholder="Choose merchant"
              initialValue={filters.merchantId ?? ""}
              onChange={(merchantId) => apply({ merchantId })}
            />
            <EntityCombobox
              key={`driver:${filterReset}`}
              scope={scope}
              kind="drivers"
              name="workerId"
              label="Drivers"
              placeholder="Choose driver"
              initialValue={filters.workerId ?? ""}
              onChange={(workerId) => apply({ workerId })}
            />
            <EntityCombobox
              key={`city:${filterReset}`}
              scope={scope}
              kind="cities"
              name="city"
              label="City / region"
              placeholder="Choose city / region"
              initialValue={filters.city ?? ""}
              initialLabel={filters.city}
              onChange={(city) => apply({ city })}
            />
          </div>
        </details>
        {filtered && (
          <div className="border-t px-4 py-2">
            <Button variant="ghost" onClick={clear}>
              {t("Clear filters")}
            </Button>
          </div>
        )}
      </form>
      <ReadState result={dashboard.result} retry={dashboard.retry}>
        {(data) =>
          data.kind === "dashboard" ? (
            data.counts.total === 0 ? (
              <div className="space-y-6">
                {Object.values(data.needsAttention).some(
                  (count) => count !== null && count > 0,
                ) && (
                  <Attention
                    data={data}
                    filters={filters}
                    search={searchState.search}
                  />
                )}
                <EmptyState
                  title={t(
                    filtered
                      ? "No parcels match these filters."
                      : "Create your first parcel",
                  )}
                  hint={t("Parcels appear here once they are created.")}
                  action={
                    filtered ? (
                      <Button variant="outline" onClick={clear}>
                        {t("Clear filters")}
                      </Button>
                    ) : permissions.manageParcels ? (
                      <Button variant="outline" onClick={() => setCreate(true)}>
                        {t("Create parcel")}
                      </Button>
                    ) : (
                      <Button variant="outline" onClick={dashboard.retry}>
                        {t("Refresh")}
                      </Button>
                    )
                  }
                />
              </div>
            ) : (
              <div className="space-y-6">
                <Attention
                  data={data}
                  filters={filters}
                  search={searchState.search}
                />
                <Pipeline
                  data={data}
                  filters={filters}
                  search={searchState.search}
                />
                <Activity
                  key={JSON.stringify([filters, searchState.search, important])}
                  data={data}
                  now={now}
                  important={important}
                  onImportant={setImportant}
                />
              </div>
            )
          ) : null
        }
      </ReadState>
      {create && (
        <OperationDialog
          title="Create parcel"
          description="Price is calculated from the merchant's plan and the destination zone."
          scope={scope}
          operation={{ resource: "parcels", action: "create" }}
          fields={parcelFields()}
          messages={{
            conflict:
              "The price changed. Review the updated quote and save again.",
          }}
          onClose={() => setCreate(false)}
          onSaved={(data) => {
            setCreate(false);
            if (data.kind === "saved" && data.id)
              router.push(`/app/parcels/${data.id}`);
            else dashboard.retry();
          }}
        />
      )}
    </>
  );
}
