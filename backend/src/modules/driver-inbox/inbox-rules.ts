/**
 * OD-247: which driver hears about a parcel change. A driver "holds" a parcel
 * while it is assigned to him and still on its way (not at the warehouse, in
 * a return, cancelled or finished). A change that gives a parcel to a driver
 * who did not hold it is PARCEL_ASSIGNED; a change that takes it from the
 * driver who held it is PARCEL_REASSIGNED_AWAY, or PARCEL_CANCELLED when the
 * parcel is cancelled (also a merchant cancellation that turns into a
 * return). Finishing a delivery is not news. A driver's own actions notify
 * nobody. At most one event per driver for one change.
 */
export type InboxParcelType = 'PARCEL_ASSIGNED' | 'PARCEL_REASSIGNED_AWAY' | 'PARCEL_CANCELLED';

/** Statuses in which the parcel is no longer with its driver. */
const AWAY = new Set([
  'AT_WAREHOUSE',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE',
  'RETURNED_TO_MERCHANT',
  'RETURNED',
  'CANCELLED',
  'DELIVERED',
]);

export type ParcelChange = {
  fromStatus: string | null;
  toStatus: string;
  /** The parcel's driver after the change. */
  workerId: string | null;
  /** On a driver change: the drivers before and after. */
  oldWorkerId?: string | null;
  newWorkerId?: string | null;
  /** The change was made by a driver (his own action). */
  byDriver?: boolean;
  /** The change cancels the parcel from the driver's point of view. */
  cancelled?: boolean;
};

export function inboxEventsFor(change: ParcelChange): Array<{ workerId: string; type: InboxParcelType }> {
  if (change.byDriver) return [];
  const driverChanged = change.oldWorkerId !== undefined || change.newWorkerId !== undefined;
  const beforeDriver = driverChanged ? (change.oldWorkerId ?? null) : change.workerId;
  const afterDriver = driverChanged ? (change.newWorkerId ?? null) : change.workerId;
  const before = beforeDriver && change.fromStatus && !AWAY.has(change.fromStatus) ? beforeDriver : null;
  const after = afterDriver && !AWAY.has(change.toStatus) ? afterDriver : null;
  const events: Array<{ workerId: string; type: InboxParcelType }> = [];
  if (before && before !== after && change.toStatus !== 'DELIVERED')
    events.push({
      workerId: before,
      type: change.cancelled || change.toStatus === 'CANCELLED' ? 'PARCEL_CANCELLED' : 'PARCEL_REASSIGNED_AWAY',
    });
  if (after && after !== before) events.push({ workerId: after, type: 'PARCEL_ASSIGNED' });
  return events;
}
