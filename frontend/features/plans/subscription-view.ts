/** OD-78: "Ends in N days" at 30 days or fewer; Legacy and no end date are always Active. */
export const ENDING_SOON_DAYS = 30;
export type PlanChip = { status: "ACTIVE" | "ENDING_SOON" | "ENDED"; daysLeft: number | null };

/** Whole Asia/Hebron calendar days between two YYYY-MM-DD dates (server `today` is already a Hebron day). */
function daysBetween(from: string, to: string): number {
  const day = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Math.round((day(to) - day(from)) / 86_400_000);
}

export function planChip(current: { legacy: boolean; endsOn: string | null }, today: string): PlanChip {
  if (current.legacy || current.endsOn === null) return { status: "ACTIVE", daysLeft: null };
  const daysLeft = daysBetween(today, current.endsOn);
  if (daysLeft < 0) return { status: "ENDED", daysLeft: 0 };
  return { status: daysLeft <= ENDING_SOON_DAYS ? "ENDING_SOON" : "ACTIVE", daysLeft };
}

/** The newest payment that was not voided. */
export function lastPayment<T extends { createdAt: string; voidedAt: string | null }>(payments: T[]): T | null {
  return payments.filter((payment) => !payment.voidedAt).reduce<T | null>((latest, payment) => (!latest || payment.createdAt > latest.createdAt ? payment : latest), null);
}
