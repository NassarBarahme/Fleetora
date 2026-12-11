import type { StatusHistoryEntry } from "./company-contract";
import type { Subscription } from "@/features/plans/subscription-contract";
import { compareInstantsDesc } from "@/lib/date-time";

export type TimelineFilter = "ALL" | "STATUS" | "PLAN";
type Assignment = Subscription["assignments"][number];
export type TimelineEntry =
  | ({ kind: "status" } & StatusHistoryEntry)
  | { kind: "plan"; id: string; at: string; from: Assignment["from"]; to: Assignment["to"]; startsOn: string; endsOn: string | null;
      reason: string | null; actorName: string | null; system: boolean };

/** One History timeline: company status changes and plan assignments, newest first. */
export function companyTimeline(status: StatusHistoryEntry[], plans: Assignment[], filter: TimelineFilter): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...(filter === "PLAN" ? [] : status.map((entry) => ({ kind: "status" as const, ...entry }))),
    ...(filter === "STATUS" ? [] : plans.map((entry) => ({
      kind: "plan" as const, id: entry.id, at: entry.createdAt, from: entry.from, to: entry.to, startsOn: entry.startsOn, endsOn: entry.endsOn,
      // A system entry's stored text is internal; the UI shows a translated label instead.
      reason: entry.system ? null : entry.reason, actorName: entry.actorName, system: entry.system,
    }))),
  ];
  // Newest first by instant (OD-221), not ISO text; ties keep the server order (stable sort).
  return entries.sort((a, b) => compareInstantsDesc(a.at, b.at));
}
