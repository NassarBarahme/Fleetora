import { compareInstantsDesc } from "@/lib/date-time";

/** OD-78: "Ends in N days" at 30 days or fewer; Legacy and no end date are always Active. */
export const ENDING_SOON_DAYS = 30;
/** OD-99: after the end date the chip shows the subscription phase (GRACE or READ_ONLY) instead of "Ended". */
export type PlanChip = { status: "ACTIVE" | "ENDING_SOON" | "GRACE" | "READ_ONLY"; daysLeft: number | null };
type ChipInput = { legacy: boolean; endsOn: string | null; phase: "ACTIVE" | "GRACE" | "READ_ONLY"; graceEndsOn: string | null };

/** Whole Asia/Hebron calendar days between two YYYY-MM-DD dates (server `today` is already a Hebron day). */
function daysBetween(from: string, to: string): number {
  const day = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Math.round((day(to) - day(from)) / 86_400_000);
}

export function planChip(current: ChipInput, today: string): PlanChip {
  // OD-95: the server computes the phase; the chip never derives it from the end date alone.
  if (current.phase === "READ_ONLY") return { status: "READ_ONLY", daysLeft: 0 };
  if (current.phase === "GRACE")
    return { status: "GRACE", daysLeft: current.graceEndsOn ? Math.max(0, daysBetween(today, current.graceEndsOn)) : 0 };
  if (current.legacy || current.endsOn === null) return { status: "ACTIVE", daysLeft: null };
  const daysLeft = Math.max(0, daysBetween(today, current.endsOn));
  return { status: daysLeft <= ENDING_SOON_DAYS ? "ENDING_SOON" : "ACTIVE", daysLeft };
}

/** The newest payment that was not voided, by instant (OD-221); on a tie the first listed; an unreadable time counts as oldest. */
export function lastPayment<T extends { createdAt: string; voidedAt: string | null }>(payments: T[]): T | null {
  return payments
    .filter((payment) => !payment.voidedAt)
    .reduce<T | null>((latest, payment) => (!latest || compareInstantsDesc(payment.createdAt, latest.createdAt) < 0 ? payment : latest), null);
}
