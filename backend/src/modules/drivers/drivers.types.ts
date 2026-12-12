// Drivers are existing Worker records, independent of login accounts.
import type { Models } from '../../prisma/generated/contract.d';
import type { DriverIdentityView, IdentityRow } from './driver-identity-data.js';
export type DriverVehicleRow = Pick<
  Models.public_Vehicle,
  'id' | 'companyId' | 'type' | 'plateNumber' | 'manufacturer' | 'model'
>;
export type DriverVehicle = Omit<DriverVehicleRow, 'companyId'>;
export type DriverRow = Pick<
  Models.public_Worker,
  'id' | 'fullName' | 'phone' | 'status'
> & Partial<IdentityRow> & { vehicle: DriverVehicleRow | null };
/**
 * OD-44/OD-38: `status` is the live operational state and is sent only to
 * Company Admin. Every permitted role receives the account state.
 */
export type DriverAccountState = 'ACTIVE' | 'SUSPENDED';
export type Driver = Pick<DriverRow, 'id' | 'phone'> & Partial<DriverIdentityView> & {
  name: string;
  accountState: DriverAccountState;
  status?: DriverRow['status'];
  vehicle: DriverVehicle | null;
};
/** OD-44 account-state tabs. They overlap, so they are filters, not a partition. */
export const DRIVER_LIST_GROUPS = [
  'ACTIVE',
  'SUSPENDED',
  'NO_VEHICLE',
  'APP_NOT_ACTIVATED',
] as const;
export type DriverListGroup = (typeof DRIVER_LIST_GROUPS)[number];
/** Open parcels currently held by the driver (ASSIGNED / OUT_FOR_DELIVERY). */
export type DriverWorkload = { assigned: number; outForDelivery: number };
export type DriverListRow = DriverRow & {
  appActivated: boolean;
  assigned: number;
  outForDelivery: number;
};
/** Live badge, Company Admin only (OD-44/OD-38); none while suspended. */
export type DriverPresence = 'ONLINE' | 'ON_BREAK' | 'OFFLINE' | null;
export type DriverListItem = Driver & {
  appActivated: boolean;
  workload: DriverWorkload;
  presence?: DriverPresence;
};
export type DriverPage = {
  companyId: string;
  items: DriverListItem[];
  page: number;
  pageSize: number;
  hasNext: boolean;
};
export type DriverCounts = {
  companyId: string;
  total: number;
  counts: Record<DriverListGroup, number>;
};
export type DriverDetails = { companyId: string; driver: Driver; warnings?: string[] };
