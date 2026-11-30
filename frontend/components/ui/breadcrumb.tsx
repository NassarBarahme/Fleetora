import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type BreadcrumbItem = { label: string; href?: string; dir?: "ltr" | "rtl" };

/** Location trail for detail/create/edit pages (DESIGN_SYSTEM: Breadcrumb). The last item is the current page. */
export function Breadcrumb({ items, label, className }: { items: BreadcrumbItem[]; label: string; className?: string }) {
  return <nav aria-label={label} className={cn("mb-3 min-w-0", className)}>
    <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
      {items.map((item, index) => {
        const last = index === items.length - 1;
        return <li key={`${index}:${item.label}`} className={cn("flex min-w-0 items-center gap-1.5", last && "max-w-full")}>
          {last || !item.href
            ? <span aria-current={last ? "page" : undefined} title={item.label} dir={item.dir} className={cn("truncate", last && "font-medium text-foreground")}>{item.label}</span>
            : <Link href={item.href} dir={item.dir} className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{item.label}</Link>}
          {!last && <ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />}
        </li>;
      })}
    </ol>
  </nav>;
}
