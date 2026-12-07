import { amount, collectionTotal } from '../parcels/parcel-domain.js';
import type { ParcelRow } from '../parcels/parcel-store.js';

/** Shipment columns a driver task needs; fees are read only to compute the amount to collect. */
export const DRIVER_TASK_FIELDS = [
  'id',
  'trackingNumber',
  'status',
  'priority',
  'recipientName',
  'recipientPhone',
  'secondaryPhone',
  'destination',
  'destinationLocality',
  'destinationArea',
  'destinationLandmark',
  'latitude',
  'longitude',
  'codMinor',
  'deliveryFeeMinor',
  'serviceFeeMinor',
  'feePayer',
  'pricingMode',
  'currency',
  'attemptCount',
  'scheduledAt',
  'revision',
] as const;
export const DRIVER_PARCEL_FIELDS = [
  ...DRIVER_TASK_FIELDS,
  'merchantId',
  'pieces',
  'weight',
  'description',
  'instructions',
  'customerNotes',
] as const;

export type DriverTaskRow = Pick<ParcelRow, (typeof DRIVER_TASK_FIELDS)[number]>;
export type DriverParcelRow = Pick<ParcelRow, (typeof DRIVER_PARCEL_FIELDS)[number]>;
export type DriverAttemptRow = {
  outcome: string;
  reason: string | null;
  note: string | null;
  createdAt: { toString(): string };
};

/**
 * DRIVER_API_V1 §3.2 `Task`. `amountToCollect` is the server's
 * collectionTotal() as a decimal string in the company currency (OD-117);
 * merchant fees, pricing and ownership fields are never returned.
 */
export function toDriverTask(row: DriverTaskRow) {
  const total = collectionTotal(
    row.codMinor,
    row.deliveryFeeMinor,
    row.serviceFeeMinor,
    row.feePayer,
    row.pricingMode,
  );
  return {
    parcelId: row.id,
    kind: 'DELIVERY' as const,
    trackingNumber: row.trackingNumber,
    status: row.status,
    priority: row.priority,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    secondaryPhone: row.secondaryPhone,
    destination: row.destination,
    destinationLocality: row.destinationLocality,
    destinationArea: row.destinationArea,
    destinationLandmark: row.destinationLandmark,
    latitude: row.latitude,
    longitude: row.longitude,
    amountToCollect: amount(total, row.currency),
    currency: row.currency,
    attemptCount: row.attemptCount,
    scheduledAt: row.scheduledAt?.toString() ?? null,
    revision: row.revision,
  };
}

/** DRIVER_API_V1 §3.2 `ParcelDetail` = Task + parcel facts, merchant name and attempts. */
export function toDriverParcel(
  row: DriverParcelRow,
  merchantName: string | null,
  attempts: DriverAttemptRow[],
) {
  return {
    ...toDriverTask(row),
    pieces: row.pieces,
    weight: row.weight,
    description: row.description,
    instructions: row.instructions,
    customerNotes: row.customerNotes,
    merchantName,
    attempts: attempts.map((attempt) => ({
      outcome: attempt.outcome,
      reason: attempt.reason,
      note: attempt.note,
      createdAt: attempt.createdAt.toString(),
    })),
  };
}
