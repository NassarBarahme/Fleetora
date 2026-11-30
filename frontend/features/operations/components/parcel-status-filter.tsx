"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, X } from "lucide-react";
import { useNarrow } from "@/components/ui/use-narrow";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLocale } from "@/lib/i18n";
import { stateLabels } from "../state-labels";
import type { ParcelListStatus } from "../parcels-list";
import { PARCEL_STATUS_GROUPS } from "../parcel-stage-groups";

const iconButton =
  "inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * OD-26 / UI-00: multi-select status filter grouped by stage, with counts and
 * colored dots. Desktop popover with max height and inner scroll; 390px bottom sheet.
 */
export function ParcelStatusFilter({
  id,
  value,
  counts,
  onChange,
}: {
  id: string;
  value: ParcelListStatus[];
  counts: Record<string, number> | null;
  onChange: (next: ParcelListStatus[]) => void;
}) {
  const { t, locale } = useLocale();
  const narrow = useNarrow();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDialogElement>(null);
  // The URL update runs in a transition; show the user's choice immediately and
  // adopt the URL value whenever it changes.
  const [choice, setChoice] = useState({ source: value, current: value });
  if (choice.source !== value) setChoice({ source: value, current: value });
  const current = choice.source === value ? choice.current : value;
  useEffect(() => {
    const dialog = sheetRef.current;
    if (open && narrow && dialog && !dialog.open) dialog.showModal();
  }, [open, narrow]);
  const summary =
    current.length === 0
      ? t("All statuses")
      : current.length === 1
        ? t(stateLabels[current[0]] ?? "Not recorded")
        : t("{count} statuses", { count: current.length });
  const change = (next: ParcelListStatus[]) => {
    setChoice({ source: value, current: next });
    onChange(next);
  };
  const toggle = (status: ParcelListStatus) =>
    change(current.includes(status) ? current.filter((item) => item !== status) : [...current, status]);
  const choices = (
    <div className="space-y-4">
      {PARCEL_STATUS_GROUPS.map((group) => (
        <fieldset key={group.label} className="min-w-0">
          <legend className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{t(group.label)}</legend>
          {group.statuses.map((status) => (
            <label
              key={status}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
            >
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-[var(--brand-navy)]"
                checked={current.includes(status)}
                onChange={() => toggle(status)}
              />
              <StatusBadge value={status}>{t(stateLabels[status] ?? "Not recorded")}</StatusBadge>
              <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                {counts ? (counts[status] ?? 0).toLocaleString("en") : ""}
              </span>
            </label>
          ))}
        </fieldset>
      ))}
      {current.length > 0 && (
        <button
          type="button"
          className="min-h-10 w-full rounded-md border border-control-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => change([])}
        >
          {t("Clear status filter")}
        </button>
      )}
    </div>
  );
  const trigger = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      className="flex min-h-10 w-full items-center justify-between gap-2 rounded-md border border-control-border bg-surface px-3 text-start text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      // The desktop Popover.Trigger toggles itself; the sheet opens from here.
      onClick={narrow ? () => setOpen(true) : undefined}
    >
      <span className="truncate">{summary}</span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
  if (narrow)
    return (
      <>
        {trigger}
        <dialog
          ref={sheetRef}
          aria-labelledby={titleId}
          dir={locale === "ar" ? "rtl" : "ltr"}
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
          className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-xl border bg-surface p-4 text-foreground shadow-lg backdrop:bg-sidebar-navy/55"
        >
          {open && (
            <>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id={titleId} className="text-base font-semibold text-brand-navy">{t("Filter by status")}</h2>
                <button type="button" className={iconButton} aria-label={t("Close status filter")} onClick={() => sheetRef.current?.close()}>
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>
              {choices}
            </>
          )}
        </dialog>
      </>
    );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" collisionPadding={8} className="z-50">
          <Popover.Popup
            aria-label={t("Filter by status")}
            finalFocus={triggerRef}
            className="max-h-[min(28rem,var(--available-height))] w-72 overflow-y-auto overscroll-contain rounded-lg border bg-surface p-2 text-foreground shadow-lg outline-none"
          >
            {choices}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
