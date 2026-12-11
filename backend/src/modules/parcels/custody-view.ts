import { custodyHeld } from './custody-hold.js';
import type { HistoryActor } from './parcel-history.js';
import type { ParcelRow, ParcelTransaction } from './parcel-store.js';

type Reader = Pick<ParcelTransaction['orm']['public'], 'ShipmentCustodyHold' | 'Company'>;

export type CustodyState =
  | 'NOT_APPLICABLE'
  | 'AWAITING_DRIVER'
  | 'CONFIRMED_BY_DRIVER'
  | 'OVERRIDDEN_BY_ADMIN';

type CustodyEvent = {
  event: string;
  source?: string | null;
  custody: string | null;
  note: string | null;
  actorId: string | null;
  occurredAt: unknown;
};

const RECEIVABLE = ['ASSIGNED', 'FAILED_DELIVERY'];
const driverConfirmation = (e: CustodyEvent) =>
  e.event === 'PHYSICAL_RECEIPT_CONFIRMED' && (e.source === 'MANUAL' || e.source === 'SCAN');
const adminOverride = (e: CustodyEvent) =>
  e.event === 'CUSTODY_RECORDED' && e.source === 'ADMIN_OVERRIDE';
/** A staff location move to the driver (no source): it decides nothing by itself. */
const staffMove = (e: CustodyEvent) =>
  e.event === 'CUSTODY_RECORDED' && !e.source && e.custody === 'DRIVER';

/**
 * OD-234: the custody state of a parcel for the staff parcel details only
 * (never driver or merchant reads, OD-38). Null when the company switch is off
 * and the parcel has no driver confirmation or override, so those responses
 * keep their shape. [events] are the parcel's history, newest first.
 */
export async function custodyView(
  orm: Reader,
  parcel: Pick<ParcelRow, 'id' | 'companyId' | 'custody' | 'status' | 'attemptCount' | 'workerId'>,
  events: readonly CustodyEvent[],
  actors: ReadonlyMap<string, HistoryActor>,
) {
  const company = await orm.Company.where({ id: parcel.companyId })
    .select('requireCustodyBeforeStart')
    .first();
  const switchOn = company?.requireCustodyBeforeStart === true;
  if (!switchOn && !events.some((e) => driverConfirmation(e) || adminOverride(e))) return null;
  let state: CustodyState = 'NOT_APPLICABLE';
  let override: { reason: string | null; actor: HistoryActor | null; occurredAt: string } | null = null;
  if (parcel.custody === 'DRIVER') {
    if (switchOn && (await custodyHeld(orm, parcel))) state = 'AWAITING_DRIVER';
    else {
      const latest = events.find((e) => driverConfirmation(e) || adminOverride(e) || staffMove(e));
      if (latest && driverConfirmation(latest)) state = 'CONFIRMED_BY_DRIVER';
      else if (latest && adminOverride(latest)) {
        state = 'OVERRIDDEN_BY_ADMIN';
        override = {
          reason: latest.note,
          actor: (latest.actorId && actors.get(latest.actorId)) || null,
          occurredAt: String(latest.occurredAt),
        };
      }
    }
  } else if (switchOn && parcel.workerId && RECEIVABLE.includes(parcel.status)) {
    state = 'AWAITING_DRIVER';
  }
  return { state, requireCustodyBeforeStart: switchOn, override };
}
