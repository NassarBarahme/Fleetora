"use client";
import { Button } from "./button";

/**
 * UI-00 StickySaveBar (DESIGN_SYSTEM.md): rendered only while a form has unsaved changes.
 * Save submits the form named by `formId`; a failure shows as text inside the bar.
 */
export function StickySaveBar({ label, formId, saveLabel, discardLabel, saving, error, onDiscard }: {
  label: string; formId: string; saveLabel: string; discardLabel: string; saving: boolean; error?: string; onDiscard: () => void;
}) {
  return <div role="region" aria-label={label}
    className="sticky bottom-0 z-20 -mx-4 mt-6 border-t border-border bg-surface px-4 py-3 shadow-[0_-4px_12px_var(--shadow-elevated-color)] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
    <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-brand-navy">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />{label}
        </p>
        {error && <p role="alert" className="mt-1 text-sm text-danger-foreground">{error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" variant="outline" disabled={saving} onClick={onDiscard}>{discardLabel}</Button>
        <Button type="submit" form={formId} disabled={saving}>{saveLabel}</Button>
      </div>
    </div>
  </div>;
}
