import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** UI-00 settings card: one labelled section of Company settings (id = the section id). */
export function SettingsCard({ id, title, hint, icon: Icon, children }: { id: string; title: string; hint?: string; icon: LucideIcon; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-20 space-y-4 rounded-xl border border-border bg-surface p-5 sm:p-6">
    <div className="min-w-0">
      <h2 id={`${id}-heading`} className="flex items-center gap-2 text-base font-semibold text-brand-navy"><Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.7} />{title}</h2>
      {hint && <p className="mt-1 text-sm leading-6 text-muted-foreground">{hint}</p>}
    </div>
    {children}
  </section>;
}
