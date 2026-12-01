import type { ReactNode } from "react";
import { statusTone, STATUS_TONE_FOREGROUNDS, type StatusTone } from "./status-map";
import { cn } from "@/lib/utils";

const tones: Record<StatusTone, string> = {
  success: "border-success-border bg-success-background",
  warning: "border-warning-border bg-warning-background",
  danger: "border-danger-border bg-danger-background",
  info: "border-in-progress-border bg-in-progress-background",
  neutral: "border-border-strong bg-muted",
};
export function StatusBadge({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  return <span data-status={value} data-tone={statusTone(value)} className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-4", tones[statusTone(value)], STATUS_TONE_FOREGROUNDS[statusTone(value)], className)}>
    <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />{children}
  </span>;
}
