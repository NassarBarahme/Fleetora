import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export type StepperStep = { label: string; state: "done" | "current" | "upcoming" };

/**
 * Read-only progress through approved stages (DESIGN_SYSTEM: Stepper). State is
 * given as text for assistive technology, never by color alone.
 */
export function Stepper({ steps, label, stateLabels, orientation = "responsive", className }: {
  steps: StepperStep[];
  label: string;
  stateLabels: Record<StepperStep["state"], string>;
  /** "vertical" keeps the stacked layout at every width, for narrow containers such as a card. */
  orientation?: "responsive" | "vertical";
  className?: string;
}) {
  const responsive = orientation === "responsive";
  return <ol aria-label={label} className={cn("flex min-w-0 flex-col gap-3", responsive && "sm:flex-row sm:items-center sm:gap-0", className)}>
    {steps.map((step, index) => <li key={step.label} aria-current={step.state === "current" ? "step" : undefined} className={cn("flex min-w-0 items-center gap-2", responsive && "sm:flex-1")}>
      <span aria-hidden="true" className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
        step.state === "done" && "border-brand-navy bg-brand-navy text-sidebar-foreground",
        step.state === "current" && "border-brand-navy bg-surface text-brand-navy ring-2 ring-brand-navy/25",
        step.state === "upcoming" && "border-border-strong bg-surface text-muted-foreground")}>
        {step.state === "done" ? <Check className="size-4" /> : index + 1}
      </span>
      <span className="min-w-0">
        <span className={cn("block truncate text-sm", step.state === "current" ? "font-semibold text-foreground" : "text-muted-foreground")}>{step.label}</span>
        <span className="sr-only">{stateLabels[step.state]}</span>
      </span>
      {responsive && index < steps.length - 1 && <span aria-hidden="true" className={cn("mx-3 hidden h-px min-w-6 flex-1 sm:block", step.state === "done" ? "bg-brand-navy" : "bg-border")} />}
    </li>)}
  </ol>;
}
