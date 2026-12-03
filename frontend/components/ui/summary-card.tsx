import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card } from "./card";
import { STATUS_TONE_FOREGROUNDS, type StatusTone } from "./status-map";

/** UI-00 SummaryCard (DESIGN_SYSTEM.md): one key fact at a glance; tone colours the detail text only. */
export function SummaryCard({ label, value, detail, tone, className }: {
  label: string; value: ReactNode; detail?: ReactNode; tone?: StatusTone; className?: string;
}) {
  return <Card className={cn("p-4 sm:p-4", className)} aria-label={label}>
    <p className="text-sm text-muted-foreground">{label}</p>
    <div className="mt-1 break-words text-lg font-semibold text-brand-navy">{value}</div>
    {detail && <p className={cn("mt-1 text-sm", tone ? STATUS_TONE_FOREGROUNDS[tone] : "text-muted-foreground")}>{detail}</p>}
  </Card>;
}
