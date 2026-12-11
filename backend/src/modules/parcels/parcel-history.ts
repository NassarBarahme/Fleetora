/**
 * FR-SH-06: presentation-safe parcel history for company staff.
 * Stored notes may hold structured audit data (edit changes, request IDs,
 * legacy before/after snapshots with pricing internals). Only the fields
 * below ever leave the server; raw notes, actor IDs and snapshots never do.
 */
export const HISTORY_CHANGE_FIELDS = [
  'recipientName',
  'recipientPhone',
  'secondaryPhone',
  'city',
  'destination',
  'description',
  'pieces',
  'weight',
  'merchantReference',
  'customerNotes',
  'instructions',
  'notes',
  'collectionMode',
  'finalCustomerAmount',
  'priority',
  'scheduledAt',
] as const;
export type HistoryChangeField = (typeof HISTORY_CHANGE_FIELDS)[number];
export type HistoryChange = {
  field: HistoryChangeField;
  from: string | null;
  to: string | null;
};
export type HistoryActor = { name: string; role: string };
export type HistoryRow = {
  id: string;
  shipmentId: string;
  event: string;
  actorId: string | null;
  oldWorkerId: string | null;
  newWorkerId: string | null;
  oldWorkerName: string | null;
  newWorkerName: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  note: string | null;
  custody: string | null;
  locationLabel: string | null;
  /** OD-230/OD-231: MANUAL, SCAN or ADMIN_OVERRIDE on custody confirmations. */
  source?: string | null;
  occurredAt: unknown;
};
export type ParcelHistoryItem = {
  id: string;
  shipmentId: string;
  event: string;
  occurredAt: unknown;
  fromStatus: string | null;
  toStatus: string | null;
  custody: string | null;
  locationLabel: string | null;
  /** OD-230/OD-231: how a custody confirmation was made; null for other events. */
  source: string | null;
  /** null means the event was recorded by the system or an unknown actor. */
  actor: HistoryActor | null;
  oldWorkerName: string | null;
  newWorkerName: string | null;
  reason: string | null;
  note: string | null;
  changes: HistoryChange[];
};

const fields = new Set<string>(HISTORY_CHANGE_FIELDS);
const isField = (value: unknown): value is HistoryChangeField =>
  typeof value === 'string' && fields.has(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function display(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  )
    return String(value);
  // Temporal/Date values serialize to ISO strings.
  if (
    typeof value === 'object' &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  ) {
    const json: unknown = value.toJSON();
    return typeof json === 'string' ? json : null;
  }
  return null;
}

/** Changed user-facing fields between two parcel views, in a stable order. */
export function historyChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): HistoryChange[] {
  return HISTORY_CHANGE_FIELDS.flatMap((field) => {
    if (!(field in before) && !(field in after)) return [];
    const from = display(before[field]),
      to = display(after[field]);
    return from === to ? [] : [{ field, from, to }];
  });
}

/** Structured note persisted for edit events. */
export function editNote(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  return JSON.stringify({ changes: historyChanges(before, after) });
}

function structured(note: string | null): Record<string, unknown> | null {
  const text = note?.trim();
  if (!text || !text.startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(text);
    return record(value) ? value : null;
  } catch {
    return null;
  }
}
function plainText(note: string | null) {
  const text = note?.trim();
  if (!text || text.startsWith('{') || text.startsWith('[')) return null;
  return text;
}
function storedChanges(data: Record<string, unknown> | null): HistoryChange[] {
  if (!data) return [];
  if (Array.isArray(data.changes))
    return data.changes.flatMap((change: unknown) =>
      record(change) &&
      isField(change.field) &&
      (change.from === null || typeof change.from === 'string') &&
      (change.to === null || typeof change.to === 'string') &&
      change.from !== change.to
        ? [{ field: change.field, from: change.from, to: change.to }]
        : [],
    );
  // Legacy merchant edits stored full before/after views.
  return record(data.before) && record(data.after)
    ? historyChanges(data.before, data.after)
    : [];
}

const REASON_STATUSES = ['FAILED_DELIVERY', 'RETURN_IN_PROGRESS', 'CANCELLED'];
const NOTE_EVENTS = new Set([
  'STATUS_CHANGED',
  'DRIVER_ASSIGNED',
  'CUSTODY_RECORDED',
  'PHYSICAL_RECEIPT_CONFIRMED',
  'COD_COLLECTED',
  'CASH_REMITTED',
]);
const REQUEST_EVENTS = new Set([
  'MERCHANT_AMEND_REQUESTED',
  'MERCHANT_CANCEL_REQUESTED',
  'MERCHANT_REQUEST_APPROVED',
  'MERCHANT_REQUEST_REJECTED',
]);

function describe(row: HistoryRow) {
  const data = structured(row.note),
    text = plainText(row.note);
  if (row.event === 'PARCEL_EDITED' || row.event === 'MERCHANT_PARCEL_EDITED')
    return { reason: null, note: null, changes: storedChanges(data) };
  if (REQUEST_EVENTS.has(row.event))
    return {
      reason: typeof data?.reason === 'string' ? plainText(data.reason) : null,
      note: null,
      changes: [],
    };
  if (row.event === 'MERCHANT_PARCEL_CANCELLED')
    return { reason: text, note: null, changes: [] };
  if (
    row.event === 'STATUS_CHANGED' &&
    REASON_STATUSES.includes(row.toStatus ?? '')
  )
    return { reason: text, note: null, changes: [] };
  return {
    reason: null,
    note: NOTE_EVENTS.has(row.event) ? text : null,
    changes: [],
  };
}

export function presentHistory(
  rows: readonly HistoryRow[],
  actors: ReadonlyMap<string, HistoryActor>,
): ParcelHistoryItem[] {
  return rows.map((row) => ({
    id: row.id,
    shipmentId: row.shipmentId,
    event: row.event,
    occurredAt: row.occurredAt,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    custody: row.custody,
    locationLabel: row.locationLabel,
    source: row.source ?? null,
    actor: (row.actorId && actors.get(row.actorId)) || null,
    oldWorkerName: row.oldWorkerName,
    newWorkerName: row.newWorkerName,
    ...describe(row),
  }));
}
