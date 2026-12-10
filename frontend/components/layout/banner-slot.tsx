"use client";

import type { SessionUser } from "@/lib/auth/session.types";
import { SubscriptionBanner } from "./subscription-banner";

/** OD-220: the one region directly under the company header for system banners. Today it carries the subscription banner (OD-98). */
export function BannerSlot({ user }: { user: SessionUser }) {
  return (
    <div data-testid="banner-slot">
      <SubscriptionBanner user={user} />
    </div>
  );
}
