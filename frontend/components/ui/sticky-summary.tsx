import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Live server-computed values a long form depends on (DESIGN_SYSTEM: StickySummary).
 * Sticky beside the form on wide screens; docked above the form actions on narrow ones.
 */
export function StickySummary({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <section aria-label={title} aria-live="polite" className={cn("rounded-lg border bg-surface p-4 shadow-sm lg:sticky lg:top-4", className)}>
    <h2 className="mb-3 text-sm font-semibold text-brand-navy">{title}</h2>
    {children}
  </section>;
}
