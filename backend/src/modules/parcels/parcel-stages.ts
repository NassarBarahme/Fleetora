import { TRANSITIONS, capabilities } from './parcel-domain.js';
import { RECEIVING_STATUSES } from './parcel.dto.js';

/**
 * OD-26: statuses a parcel can currently enter, in operational stage order.
 * Lists, tabs and the Today's-work pipeline use this order.
 */
export const REACHABLE_STATUSES = [
  'CREATED',
  'RECEIVED_FROM_MERCHANT',
  'AT_WAREHOUSE',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'FAILED_DELIVERY',
  'DELIVERED',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE',
  'RETURNED_TO_MERCHANT',
  'CANCELLED',
] as const;
/** Historical statuses no transition enters; existing rows stay readable. */
export const LEGACY_STATUSES = Object.keys(TRANSITIONS).filter(
  (status) => !(REACHABLE_STATUSES as readonly string[]).includes(status),
);
/** Statuses the assignment action accepts (single and bulk). */
export const ASSIGNABLE_STATUSES: readonly string[] = [
  'RECEIVED_FROM_MERCHANT',
  'AT_WAREHOUSE',
  'ASSIGNED',
  'FAILED_DELIVERY',
];
/** Parcels waiting for a first driver: received, not yet assigned. */
export const UNASSIGNED_WAITING_STATUSES = [
  'RECEIVED_FROM_MERCHANT',
  'AT_WAREHOUSE',
] as const;
/** OD-30: REQUESTED plus CONFIRMED-but-not-received; PROPOSED waits on the merchant. */
export const PENDING_PICKUP_STATUSES = ['REQUESTED', 'CONFIRMED'] as const;
export const PENDING_RETURN_STATUSES = [
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE',
] as const;
/** OD-31 target statuses of important activity. */
export const IMPORTANT_TARGET_STATUSES = [
  'FAILED_DELIVERY',
  'RETURN_IN_PROGRESS',
  'CANCELLED',
] as const;

type ActivityShape = {
  event: string;
  fromStatus: string | null;
  toStatus: string | null;
  oldWorkerId: string | null;
  newWorkerId: string | null;
};
/** OD-31: failed delivery, return started, cancellation, driver change. */
export function isImportantActivity(row: ActivityShape) {
  const enteredImportant =
    (IMPORTANT_TARGET_STATUSES as readonly string[]).includes(
      row.toStatus ?? '',
    ) && row.fromStatus !== row.toStatus;
  const driverChanged =
    (row.oldWorkerId !== null || row.newWorkerId !== null) &&
    row.oldWorkerId !== row.newWorkerId;
  return enteredImportant || driverChanged;
}

/** Targets that have their own endpoint and are never sent as a plain transition. */
const DEDICATED_TARGETS = [
  'ASSIGNED',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_WAREHOUSE',
  'RETURNED_TO_MERCHANT',
];
const DRIVER_TARGETS = ['OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY'];

export type RowActions = {
  transitions: string[];
  assign: boolean;
  startReturn: boolean;
  advanceReturn: boolean;
};
/**
 * Actions a list row may offer, mirroring the server checks of the
 * transition, assignment and return endpoints. The endpoints still decide.
 */
export function rowActions(
  role: string,
  parcel: { status: string; custody: string | null; workerId: string | null },
  /** OD-156: delivery needs the collection, which only COMPANY_ADMIN may record (OD-144). */
  deliveryRequiresCollection = false,
): RowActions {
  const can = capabilities(role);
  const targets = TRANSITIONS[parcel.status] ?? [];
  return {
    transitions: targets.filter(
      (target) =>
        !DEDICATED_TARGETS.includes(target) &&
        !(
          target === 'DELIVERED' &&
          deliveryRequiresCollection &&
          role !== 'COMPANY_ADMIN'
        ) &&
        (RECEIVING_STATUSES.includes(target)
          ? can.warehouseOperations
          : can.manageParcels) &&
        (!DRIVER_TARGETS.includes(target) || parcel.workerId !== null),
    ),
    assign:
      can.manageParcels &&
      ASSIGNABLE_STATUSES.includes(parcel.status) &&
      parcel.custody !== 'DRIVER',
    startReturn: can.manageReturns && targets.includes('RETURN_IN_PROGRESS'),
    advanceReturn:
      can.advanceReturns &&
      (PENDING_RETURN_STATUSES as readonly string[]).includes(parcel.status),
  };
}
