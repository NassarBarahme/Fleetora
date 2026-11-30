import { businessToday, shiftIsoDate } from "@/lib/date-time";
import type { HistoryEvent } from "./operations-contract";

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
