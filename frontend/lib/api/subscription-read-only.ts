/**
 * OD-98: the backend refuses a write while the company subscription is READ_ONLY
 * with 409 and code SUBSCRIPTION_READ_ONLY. Company users receive details
 * { endedOn, readOnlySince }; merchant users receive no details (OD-91). Other
 * 409 responses keep their existing meaning, so callers check this first.
 */
export type SubscriptionReadOnly =
  | { endedOn: string; readOnlySince: string }
  | { endedOn: null; readOnlySince: null };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}
const day = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function subscriptionReadOnlyFrom(body: unknown): SubscriptionReadOnly | null {
  const envelope = record(body);
  if (envelope?.code !== "SUBSCRIPTION_READ_ONLY") return null;
  const details = record(envelope.details);
  // Without both verifiable dates the user gets the generic message, never an invented date.
  return details && day(details.endedOn) && day(details.readOnlySince)
    ? { endedOn: details.endedOn, readOnlySince: details.readOnlySince }
    : { endedOn: null, readOnlySince: null };
}
