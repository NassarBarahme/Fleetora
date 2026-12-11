import type { HistoryActor } from "@/features/operations/operations-contract";

/** OD-234: the custody states of the staff parcel details (DRIVER_API_V1 §10.7). */
export const CUSTODY_STATES = ["NOT_APPLICABLE", "AWAITING_DRIVER", "CONFIRMED_BY_DRIVER", "OVERRIDDEN_BY_ADMIN"] as const;
export type CustodyState = (typeof CUSTODY_STATES)[number];
export type CustodyOverride = { reason: string | null; actor: HistoryActor | null; occurredAt: string };
export type CustodyInfo = { state: CustodyState; requireCustodyBeforeStart: boolean; override: CustodyOverride | null };

/** The backend's reason limit for an override (OD-231): 1..500 characters after trimming. */
export const OVERRIDE_REASON_MAX = 500;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Absent → null (switch off, nothing recorded); present but malformed → "invalid". */
export function readCustody(value: unknown): CustodyInfo | null | "invalid" {
  if (value === undefined) return null;
  if (!record(value) || !CUSTODY_STATES.some((state) => state === value.state) || typeof value.requireCustodyBeforeStart !== "boolean")
    return "invalid";
  const state = CUSTODY_STATES.find((item) => item === value.state)!;
  if (value.override === null) return { state, requireCustodyBeforeStart: value.requireCustodyBeforeStart, override: null };
  const override = value.override;
  if (
    !record(override) ||
    typeof override.occurredAt !== "string" ||
    !(override.reason === null || typeof override.reason === "string") ||
    !(override.actor === null || (record(override.actor) && typeof override.actor.name === "string" && typeof override.actor.role === "string"))
  )
    return "invalid";
  return {
    state,
    requireCustodyBeforeStart: value.requireCustodyBeforeStart,
    override: {
      reason: override.reason,
      actor: override.actor === null ? null : { name: String(override.actor.name), role: String(override.actor.role) },
      occurredAt: override.occurredAt,
    },
  };
}

export type CustodyBadge = { state: Exclude<CustodyState, "NOT_APPLICABLE">; icon: "clock" | "check" | "shield"; tone: "warning" | "success" | "info" };

/** The badge, with its icon, or null when custody is not relevant for this parcel. */
export function custodyBadge(info: CustodyInfo | null): CustodyBadge | null {
  switch (info?.state) {
    case "AWAITING_DRIVER":
      return { state: info.state, icon: "clock", tone: "warning" };
    case "CONFIRMED_BY_DRIVER":
      return { state: info.state, icon: "check", tone: "success" };
    case "OVERRIDDEN_BY_ADMIN":
      return { state: info.state, icon: "shield", tone: "info" };
    default:
      return null;
  }
}

/** COMPANY_ADMIN only, and only while the parcel waits for its driver (the server decides again). */
export const canOverrideCustody = (info: CustodyInfo | null, role: string) =>
  role === "COMPANY_ADMIN" && info?.state === "AWAITING_DRIVER";

export function overrideReasonState(text: string) {
  const length = text.trim().length;
  return { length: text.length, valid: length >= 1 && length <= OVERRIDE_REASON_MAX };
}

/**
 * B3: after a staff move to a driver (assignment, or custody recorded as DRIVER)
 * the parcel waits for the driver when the switch is on; a one-line note says so.
 */
export function awaitingNoteAfter(operation: { action?: string; input?: Record<string, unknown> } | null, info: CustodyInfo | null) {
  if (!operation || info?.state !== "AWAITING_DRIVER" || !info.requireCustodyBeforeStart) return false;
  return operation.action === "assignment" || (operation.action === "location" && operation.input?.custody === "DRIVER");
}
