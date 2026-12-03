"use client";

import { CircleAlert, TriangleAlert } from "lucide-react";
import type { SessionUser } from "@/lib/auth/session.types";
import { useLocale } from "@/lib/i18n";
import { subscriptionBanner } from "@/lib/subscription-copy";
import { cn } from "@/lib/utils";

const tones = {
  warning: "border-warning-border bg-warning-background text-warning",
  danger: "border-danger-border bg-danger-background text-danger-foreground",
} as const;

/** OD-98 SubscriptionBanner (DESIGN_SYSTEM.md): one strip under the company app header in GRACE and READ_ONLY. */
export function SubscriptionBanner({ user }: { user: SessionUser }) {
  const { locale, t } = useLocale();
  const banner = subscriptionBanner(user.company?.subscription, user.role, locale, t);
  if (!banner) return null;
  const Icon = banner.tone === "danger" ? CircleAlert : TriangleAlert;
  return (
    <p role="status" className={cn("flex items-start gap-2 border-b px-4 py-3 text-sm leading-6 sm:px-6 lg:px-8", tones[banner.tone])}>
      <Icon aria-hidden="true" className="mt-1 size-4 shrink-0" />
      <span className="min-w-0 break-words">{banner.text}</span>
    </p>
  );
}
