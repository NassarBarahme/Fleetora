import type { MouseEvent } from "react";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLocale } from "@/lib/i18n";
import { formatPhoneDisplay } from "@/lib/phone";
import type { DriverListItem } from "../drivers.types";
import { DriverVehicleSummary } from "./driver-vehicle";

/** Initials from the first and last name, by user-perceived character. */
export function driverInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = Array.from(parts[0])[0];
  return parts.length > 1 ? first + Array.from(parts[parts.length - 1])[0] : first;
}

export function DriverCard({
  driver,
  showPresence,
  onSelect,
}: {
  driver: DriverListItem;
  /** OD-44/OD-38: Company Admin only. */
  showPresence: boolean;
  onSelect: () => void;
}) {
  const { t } = useLocale();
  const name = driver.name.trim() || t("Name not provided");
  // UI-00: the whole card opens the driver; inner controls keep their own action.
  const open = (event: MouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest("a,button,input,label,[role=menuitem]")) return;
    onSelect();
  };
  const openFromName = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onSelect();
  };
  const presence = showPresence ? driver.presence : undefined;
  return (
    <li className="min-w-0">
      <article
        aria-labelledby={`driver-${driver.id}`}
        onClick={open}
        className="flex h-full min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border border-border bg-surface transition-colors hover:border-border-strong focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 motion-reduce:transition-none"
      >
        <div className="flex flex-1 items-start gap-3 p-5">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-surface-secondary text-sm font-semibold uppercase text-foreground"
          >
            {driverInitials(driver.name)}
          </span>
          <div className="min-w-0 flex-1">
            <h3 id={`driver-${driver.id}`} className="text-base font-semibold leading-6 [overflow-wrap:anywhere]">
              <button
                type="button"
                onClick={openFromName}
                className="rounded-sm text-start text-brand-navy-hover underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <bdi>{name}</bdi>
              </button>
            </h3>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              <bdi dir="ltr" className="tabular-nums">{formatPhoneDisplay(driver.phone)}</bdi>
            </p>
            <div className="mt-3 flex min-w-0 flex-wrap gap-2">
              {driver.accountState === "SUSPENDED" && <StatusBadge value="SUSPENDED">{t("Suspended")}</StatusBadge>}
              {presence && <StatusBadge value={presence === "ONLINE" ? "ACTIVE" : presence}>{t(`driverPage.presence.${presence}`)}</StatusBadge>}
              {!driver.appActivated && (
                <span className="rounded-md border border-border bg-muted px-2 py-1 text-xs text-muted-foreground">{t("driverPage.appNotActivated")}</span>
              )}
            </div>
          </div>
        </div>
        <div className="border-y border-border bg-surface-secondary/60 px-5 py-4">
          <DriverVehicleSummary vehicle={driver.vehicle} compact />
        </div>
        <div className="px-5 py-3">
        <p id={`driver-${driver.id}-workload`} className="text-xs font-medium text-foreground">{t("driverPage.workload")}</p>
        <dl aria-labelledby={`driver-${driver.id}-workload`} className="mt-2 grid grid-cols-2 gap-3 text-sm">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t("driverPage.assigned")}</dt>
            <dd className="font-semibold tabular-nums">{driver.workload.assigned.toLocaleString("en")}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t("driverPage.outForDelivery")}</dt>
            <dd className="font-semibold tabular-nums">{driver.workload.outForDelivery.toLocaleString("en")}</dd>
          </div>
        </dl>
        </div>
      </article>
    </li>
  );
}

export function DriverCardSkeletons({
  label = "Loading drivers...",
}: {
  label?: string;
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            className="overflow-hidden rounded-lg border border-border bg-surface motion-safe:animate-pulse"
          >
            <div className="flex gap-3 p-5">
              <div className="size-10 shrink-0 rounded-full bg-muted" />
              <div className="flex-1 space-y-3">
                <div className="h-5 w-3/4 rounded bg-muted" />
                <div className="h-4 w-full rounded bg-muted" />
                <div className="h-6 w-20 rounded bg-muted" />
              </div>
            </div>
            <div className="border-y border-border bg-muted p-5">
              <div className="h-14 rounded bg-surface" />
            </div>
            <div className="p-4">
              <div className="h-5 w-24 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
