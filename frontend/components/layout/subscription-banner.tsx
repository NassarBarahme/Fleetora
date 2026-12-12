"use client";

import type { SessionUser } from "@/lib/auth/session.types";
import { useLocale } from "@/lib/i18n";
import { subscriptionBanner } from "@/lib/subscription-copy";
import { SystemBanner } from "./system-banner";

/** OD-98 SubscriptionBanner (DESIGN_SYSTEM.md): the strip shown in GRACE and READ_ONLY, drawn through the shared SystemBanner. */
export function SubscriptionBanner({ user }: { user: SessionUser }) {
  const { locale, t } = useLocale();
  const banner = subscriptionBanner(user.company?.subscription, user.role, locale, t);
  if (!banner) return null;
  return <SystemBanner tone={banner.tone}>{banner.text}</SystemBanner>;
}
