import { amount, collectionTotal } from '../parcels/parcel-domain.js';
import type { ParcelRow } from '../parcels/parcel-store.js';
import { BUSINESS_TIME_ZONE } from '../../common/business-time.js';
import type {
  DriverHistoryRow,
  DriverMoneyRow,
} from './driver-tasks.repository.js';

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

const openTotal = (row: DriverMoneyRow) =>
  collectionTotal(
    row.codMinor,
    row.deliveryFeeMinor,
    row.serviceFeeMinor,
    row.feePayer,
    row.pricingMode,
  );

/**
 * DRIVER_API_V1 v1.1 `HistoryItem`. Data minimization: recipient name,
 * locality and area only; never a phone, street/destination, landmark,
 * coordinates, merchant, fees or anything about the company headquarters.
 */
export function toDriverHistoryItem(row: DriverHistoryRow) {
  const collected =
    row.collectedMinor !== null && row.collectionCurrency !== null
      ? amount(row.collectedMinor, row.collectionCurrency)
      : null;
  return {
    id: row.id,
    parcelId: row.parcelId,
    trackingNumber: row.trackingNumber,
    status:
      row.outcome === 'DELIVERED'
        ? ('DELIVERED' as const)
        : ('FAILED_DELIVERY' as const),
    finalizedAt: row.finalizedAt,
    recipientName: row.recipientName,
    destinationLocality: row.destinationLocality,
    destinationArea: row.destinationArea,
    amountToCollect: amount(openTotal(row), row.currency),
    currency: row.currency,
    collectedAmount: collected,
    collectionMethod: collected === null ? null : row.collectionMethod,
    failureReason: row.outcome === 'FAILED' ? row.reason : null,
  };
}

/** DRIVER_API_V1 v1.1 `DaySummary`: counts and server-computed money strings. */
export function toDriverDaySummary(
  date: string,
  row: {
    currency: string;
    assigned: number;
    outForDelivery: number;
    delivered: number;
    failed: number;
    codDeliveries: number;
    collectedMinor: bigint;
    open: DriverMoneyRow[];
  },
) {
  const expected = row.open.reduce((sum, task) => sum + openTotal(task), 0n);
  return {
    date,
    timeZone: BUSINESS_TIME_ZONE,
    assigned: row.assigned,
    outForDelivery: row.outForDelivery,
    deliveredToday: row.delivered,
    failedToday: row.failed,
    cod: {
      currency: row.currency,
      expectedOpen: amount(expected, row.currency),
      collectedToday: amount(row.collectedMinor, row.currency),
      codDeliveriesToday: row.codDeliveries,
    },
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
