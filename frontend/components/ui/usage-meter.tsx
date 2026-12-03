import { useId } from "react";
import { cn } from "@/lib/utils";
import type { StatusTone } from "./status-map";

/** OD-73 levels as reported by the server; the meter never computes its own. */
export type UsageLevel = "OK" | "NEAR" | "AT_LIMIT" | "UNLIMITED";
export function usageTone(level: UsageLevel): StatusTone {
  return level === "AT_LIMIT" ? "danger" : level === "NEAR" ? "warning" : "neutral";
}
const fills: Record<StatusTone, string> = {
  neutral: "bg-brand-navy", success: "bg-brand-navy", info: "bg-brand-navy",
  warning: "bg-warning", danger: "bg-danger-foreground",
};
const texts: Partial<Record<StatusTone, string>> = { warning: "text-warning", danger: "text-danger-foreground" };

/**
 * UI-00 UsageMeter (DESIGN_SYSTEM.md): label, used / limit, a bar and a short status text.
 * Unlimited shows no bar. The status text is always visible, never colour alone.
 */
export function UsageMeter({ label, used, limit, level, statusText, unlimitedText, className }: {
  label: string; used: number; limit: number | null; level: UsageLevel; statusText: string; unlimitedText: string; className?: string;
}) {
  const id = useId();
  const tone = usageTone(level);
  const percent = limit === null ? 0 : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100));
  return <div className={cn("min-w-0 rounded-lg border bg-surface p-4", className)}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p id={id} className="text-sm text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold text-brand-navy">
        <bdi dir="ltr" className="tabular-nums">{used.toLocaleString("en")}{limit !== null && <span className="text-sm font-normal text-muted-foreground"> / {limit.toLocaleString("en")}</span>}</bdi>
      </p>
    </div>
    {limit === null ? <p className="mt-3 text-sm text-muted-foreground">{unlimitedText}</p> : <>
      <div role="meter" aria-labelledby={id} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${used} / ${limit} · ${statusText}`} className="mt-3 h-2 overflow-hidden rounded-full bg-border">
        <div className={cn("h-full rounded-full motion-safe:transition-[width]", fills[tone])} style={{ width: `${percent}%` }} />
      </div>
      <p className={cn("mt-2 text-sm", texts[tone] ?? "text-muted-foreground")}>{statusText}</p>
    </>}
  </div>;
}
