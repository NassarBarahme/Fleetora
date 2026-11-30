"use client";
import { useState } from "react";
import { StatusBadge } from "@/components/ui/status-badge";
import { statusTone } from "@/components/ui/status-map";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { stateLabels } from "../state-labels";
import type { ParcelListStatus } from "../parcels-list";
import {
  PARCEL_STATUS_GROUPS,
  activeStatusGroup,
  groupCount,
  groupNeedsAttention,
  toggleGroupStatus,
} from "../parcel-stage-groups";

const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * OD-35: All + the four stage groups as primary tabs, then status chips for the
 * active group. Every choice is a status list in the URL; tabs never scroll.
 */
export function ParcelStatusTabs({
  value,
  counts,
  total,
  onChange,
}: {
  value: ParcelListStatus[];
  counts: Record<string, number> | null;
  total: number | null;
  onChange: (next: ParcelListStatus[]) => void;
}) {
  const { t } = useLocale();
  // The URL update runs in a transition; reflect the choice at once and adopt the URL value when it changes.
  const [choice, setChoice] = useState({ source: value, current: value });
  if (choice.source !== value) setChoice({ source: value, current: value });
  const current = choice.source === value ? choice.current : value;
  const change = (next: ParcelListStatus[]) => {
    setChoice({ source: value, current: next });
    onChange(next);
  };
  const active = activeStatusGroup(current);
  const count = (amount: number | null) =>
    amount === null ? null : <span data-count-pill className={pill}>{amount.toLocaleString("en")}</span>;
  return (
    <>
      <nav aria-label={t("Parcel status")} className="mb-3 min-w-0">
        <ul data-status-strip className="grid grid-cols-5 border-b sm:flex sm:gap-2">
          {[null, ...PARCEL_STATUS_GROUPS].map((group) => {
            const pressed = group === null ? active === null : active === group;
            const attention = group !== null && counts !== null && groupNeedsAttention(group, counts);
            return (
              <li key={group?.label ?? "all"} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => change(group === null ? [] : [...group.statuses])}
                  className={cn(
                    "-mb-px flex min-h-12 w-full flex-col items-center justify-center gap-1 border-b-2 px-1 text-center text-xs leading-4 break-words sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
                    focus,
                    pressed ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{group === null ? t("All") : t(group.label)}</span>
                  <span className="inline-flex items-center gap-1">
                    {count(group === null ? total : counts && groupCount(group, counts))}
                    {attention && (
                      <>
                        <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />
                        <span className="sr-only">{t("Needs attention")}</span>
                      </>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      {active && (
        <div role="group" aria-label={t("Statuses in group")} data-status-strip className="mb-4 flex min-w-0 flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={active.statuses.every((status) => current.includes(status))}
            onClick={() => change([...active.statuses])}
            className={cn("inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-sm aria-pressed:border-brand-navy aria-pressed:bg-primary-subtle aria-pressed:font-semibold", focus)}
          >
            {t("All in group")}
            {count(counts && groupCount(active, counts))}
          </button>
          {active.statuses.map((status) => {
            const pressed = current.includes(status) && !active.statuses.every((item) => current.includes(item));
            return (
              <button
                key={status}
                type="button"
                data-tone={statusTone(status)}
                aria-pressed={pressed}
                onClick={() => change(toggleGroupStatus(active, current, status))}
                className={cn("inline-flex min-h-10 items-center gap-2 rounded-full border px-1.5 pe-3 text-sm data-[tone=danger]:border-danger-border data-[tone=danger]:bg-danger-background aria-pressed:border-brand-navy aria-pressed:bg-primary-subtle", focus)}
              >
                <StatusBadge value={status}>{t(stateLabels[status] ?? "Not recorded")}</StatusBadge>
                {count(counts && (counts[status] ?? 0))}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
