import { businessToday, shiftIsoDate } from "@/lib/date-time";
import type { HistoryEvent } from "./operations-contract";
import { statusTone, type StatusTone } from "@/components/ui/status-map";

export const SELECTED_CHIP_CLASS_NAME =
  "border-brand-navy bg-brand-navy text-sidebar-foreground hover:border-brand-navy-hover hover:bg-brand-navy-hover hover:text-sidebar-foreground";

/** Event presentation takes priority over the parcel's status snapshot. */
export function activityTone(
  event: Pick<HistoryEvent, "event" | "toStatus">,
): StatusTone {
  if (event.event === "DRIVER_ASSIGNED") return statusTone("ASSIGNED");
  if (event.event === "MERCHANT_PARCEL_CANCELLED")
    return statusTone("CANCELLED");
  if (
    event.event === "STATUS_CHANGED" &&
    event.toStatus &&
    ["FAILED_DELIVERY", "CANCELLED", "ASSIGNED", "DELIVERED"].includes(
      event.toStatus,
    )
  )
    return statusTone(event.toStatus);
  return "neutral";
}

export type DashboardActivity = HistoryEvent & {
  shipmentId: string;
  trackingNumber: string | null;
  merchantName: string | null;
  important: boolean;
};
export type AttentionCounts = {
  failedDeliveries: number;
  unassigned: number;
  pendingPickups: number | null;
  pendingReturns: number;
};
export function todayRanges(now: Date = new Date()) {
  const today = businessToday(now),
    yesterday = shiftIsoDate(today, -1);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return [
    { key: "Today", from: today, to: today },
    { key: "Yesterday", from: yesterday, to: yesterday },
    {
      key: "This week",
      from: shiftIsoDate(today, -((weekday + 1) % 7)),
      to: today,
    },
  ] as const;
}
