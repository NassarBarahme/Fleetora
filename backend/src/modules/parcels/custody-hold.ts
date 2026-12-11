import type { ParcelRow, ParcelTransaction } from './parcel-store.js';

type HoldReader = Pick<ParcelTransaction['orm']['public'], 'ShipmentCustodyHold'>;

/** OD-232: the company's custody switch, read in the caller's transaction. */
export async function custodySwitchOn(tx: ParcelTransaction, companyId: string) {
  const row = await tx.orm.public.Company.where({ id: companyId })
    .select('requireCustodyBeforeStart')
    .first();
  return row?.requireCustodyBeforeStart === true;
}

/**
 * OD-234: true when a staff location move placed this parcel with its driver
 * while the switch was on and nothing has happened since: the parcel is still
 * in DRIVER custody with the status and attempt count it had then. Callers
 * read it only when the switch is on, so a company with the switch off never
 * sees it.
 */
export async function custodyHeld(
  orm: HoldReader,
  parcel: Pick<ParcelRow, 'id' | 'companyId' | 'custody' | 'status' | 'attemptCount'>,
) {
  if (parcel.custody !== 'DRIVER') return false;
  const hold = await orm.ShipmentCustodyHold.where({
    shipmentId: parcel.id,
    companyId: parcel.companyId,
  }).first();
  return (
    !!hold &&
    hold.status === parcel.status &&
    hold.attemptCount === parcel.attemptCount
  );
}

/** Places (or replaces) the hold after a staff move to the driver. */
export async function placeCustodyHold(
  tx: ParcelTransaction,
  parcel: Pick<ParcelRow, 'id' | 'companyId' | 'status' | 'attemptCount'>,
  actorId: string,
) {
  await releaseCustodyHold(tx, parcel);
  await tx.orm.public.ShipmentCustodyHold.create({
    shipmentId: parcel.id,
    companyId: parcel.companyId,
    status: parcel.status,
    attemptCount: parcel.attemptCount,
    actorId,
  });
}

/** The driver confirmed, or an administrator overrode: nothing is held any more. */
export async function releaseCustodyHold(
  tx: ParcelTransaction,
  parcel: Pick<ParcelRow, 'id' | 'companyId'>,
) {
  await tx.orm.public.ShipmentCustodyHold.where({
    shipmentId: parcel.id,
    companyId: parcel.companyId,
  }).deleteAll();
}
