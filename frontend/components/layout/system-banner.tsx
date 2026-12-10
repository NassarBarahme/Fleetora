"use client";

import type { ReactNode } from "react";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

const tones = {
  warning: "border-warning-border bg-warning-background text-warning",
  danger: "border-danger-border bg-danger-background text-danger-foreground",
} as const;

/** One full-width system strip for the BannerSlot (OD-220 / DESIGN_SYSTEM.md): icon plus text, polite status, never dismissible. */
export function SystemBanner({ tone, children }: { tone: keyof typeof tones; children: ReactNode }) {
  const Icon = tone === "danger" ? CircleAlert : TriangleAlert;
  return (
    <p role="status" className={cn("flex items-start gap-2 border-b px-4 py-3 text-sm leading-6 sm:px-6 lg:px-8", tones[tone])}>
      <Icon aria-hidden="true" className="mt-1 size-4 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
