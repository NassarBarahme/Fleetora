import { record } from "@/features/platform/platform-contract";
import { isPlanLimit } from "./plan-contract";
import {
  NOTE_MAX,
  REASON_MAX,
  isException,
  isLimitKey,
  isPayment,
  isPaymentCurrency,
  isSubscription,
  validPaymentAmount,
} from "./subscription-contract";

const ACTIONS = ["subscription", "assignPlan", "addException", "removeException", "recordPayment", "voidPayment"] as const;
export const isSubscriptionAction = (value: unknown) => ACTIONS.some((action) => action === value);
type Dispatch = { path: string; method: "GET" | "POST"; body?: unknown };
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const onlyKeys = (input: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(input).every((key) => ["action", "userId", "companyId", ...allowed].includes(key));
const id = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const positive = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;
const reason = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 && value.length <= REASON_MAX ? value.trim() : null;
/** A calendar date string, or null when empty/absent; `undefined` when invalid. */
function optionalDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : undefined;
}

/** Maps a validated subscription operation (OD-62..OD-68) to its backend request, or `null` when invalid. */
export function subscriptionDispatch(input: Record<string, unknown>): Dispatch | null {
  if (!id(input.companyId)) return null;
  const base = `platform/companies/${input.companyId}/subscription`;
  switch (input.action) {
    case "subscription":
      return onlyKeys(input, []) ? { path: base, method: "GET" } : null;
    case "assignPlan": {
      const endsOn = optionalDate(input.endsOn), why = reason(input.reason);
      if (!onlyKeys(input, ["planId", "endsOn", "reason", "expectedSequence"]) || !id(input.planId) || endsOn === undefined || !why || !positive(input.expectedSequence)) return null;
      return { path: `${base}/assignments`, method: "POST", body: { planId: input.planId, endsOn, reason: why, expectedSequence: input.expectedSequence } };
    }
    case "addException": {
      const endsOn = optionalDate(input.endsOn), why = reason(input.reason);
      if (!onlyKeys(input, ["limitKey", "value", "reason", "endsOn"]) || !isLimitKey(input.limitKey) || !isPlanLimit(input.value) || endsOn === undefined || !why) return null;
      return { path: `${base}/exceptions`, method: "POST", body: { limitKey: input.limitKey, value: input.value, reason: why, endsOn } };
    }
    case "removeException":
      return onlyKeys(input, ["id", "revision"]) && id(input.id) && positive(input.revision)
        ? { path: `${base}/exceptions/${input.id}/remove`, method: "POST", body: { revision: input.revision } }
        : null;
    case "recordPayment": {
      const { periodFrom, periodTo, amount, currency, note } = input;
      const from = optionalDate(periodFrom), to = optionalDate(periodTo);
      if (!onlyKeys(input, ["periodFrom", "periodTo", "amount", "currency", "note"]) || !from || !to || from > to) return null;
      if (!isPaymentCurrency(currency) || typeof amount !== "string" || !validPaymentAmount(amount, currency)) return null;
      if (note !== undefined && note !== null && (typeof note !== "string" || note.length > NOTE_MAX)) return null;
      const cleanNote = typeof note === "string" && note.trim() ? note.trim() : null;
      return { path: `${base}/payments`, method: "POST", body: { periodFrom: from, periodTo: to, amount, currency, note: cleanNote } };
    }
    case "voidPayment": {
      const why = reason(input.reason);
      return onlyKeys(input, ["id", "revision", "reason"]) && id(input.id) && positive(input.revision) && why
        ? { path: `${base}/payments/${input.id}/void`, method: "POST", body: { revision: input.revision, reason: why } }
        : null;
    }
    default:
      return null;
  }
}

/** Validates the backend data for a subscription operation before it reaches the browser. */
export function validSubscriptionData(action: unknown, data: unknown): boolean {
  if (!record(data)) return false;
  const { exception, payment } = data;
  if (!isSubscription(data)) return false;
  if (action === "addException") return isException(exception);
  if (action === "recordPayment") return isPayment(payment);
  return true;
}

/** Server rule messages that keep their own client status (OD-60, OD-62, OD-64..OD-67). */
const messages: Record<string, string> = {
  "Archived plans cannot be assigned": "archived-plan",
  "Subscription changed; reload and try again": "stale",
  "Exception changed; reload and try again": "stale",
  "Payment changed; reload and try again": "stale",
  "Exception already removed": "stale",
  "Payment already voided": "stale",
  "An exception for this limit already exists": "exception-exists",
  "Legacy has no end date": "legacy-end",
  "End date must be today or later": "past-end",
  "An exception can only raise a limit": "not-raised",
  "This limit is already unlimited": "already-unlimited",
  "Invalid payment period": "invalid-period",
  "Invalid monetary amount or currency": "invalid-amount",
};
export function subscriptionError(status: number, message: unknown): string | undefined {
  return (status === 400 || status === 409) && typeof message === "string" ? messages[message] : undefined;
}
