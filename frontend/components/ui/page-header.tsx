import type { ReactElement, ReactNode } from "react";
export function PageHeader({ title, hint, primaryAction, children, as: Heading = "h2" }: { title: ReactNode; hint?: ReactNode; primaryAction?: ReactElement; children?: ReactNode; as?: "h1" | "h2" }) {
  return <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
    <div className="min-w-0"><Heading className="text-xl font-semibold leading-7 text-brand-navy">{title}</Heading>{hint && <p className="mt-1 text-sm leading-6 text-muted-foreground">{hint}</p>}</div>
    <div className="flex flex-wrap items-center gap-3">{children}{primaryAction}</div>
  </div>;
}
