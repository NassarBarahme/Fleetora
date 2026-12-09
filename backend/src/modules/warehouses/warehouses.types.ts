import type { Models } from '../../prisma/generated/contract.d';

export type WarehouseRow = Pick<
  Models.public_Warehouse,
  | 'id'
  | 'name'
  | 'address'
  | 'archivedAt'
  | 'phone'
  | 'contactName'
  | 'openingHours'
  | 'instructions'
  | 'latitude'
  | 'longitude'
> & {
  /** Parcels currently AT_WAREHOUSE in this warehouse. */
  heldParcels: number;
  /** Pickup requests still waiting to use this warehouse (the archive-blocking states). */
  openPickups: number;
};
export type Warehouse = {
  id: string;
  name: string;
  address: string;
  archived: boolean;
  phone: string | null;
  contactName: string | null;
  openingHours: string | null;
  instructions: string | null;
  latitude: number | null;
  longitude: number | null;
  heldParcels: number;
  openPickups: number;
};
export type WarehouseReceipt = {
  parcelId: string;
  trackingNumber: string | null;
  kind: 'AT_WAREHOUSE' | 'RETURNED_TO_WAREHOUSE';
  receivedAt: string;
};
export type WarehousePage = {
  companyId: string;
  items: Warehouse[];
  page: number;
  pageSize: number;
  hasNext: boolean;
};
export type WarehouseDetails = {
  companyId: string;
  warehouse: Warehouse;
  receipts: WarehouseReceipt[];
};
/** One open pickup that blocks archiving, as listed in the refusal. */
export type BlockingPickup = {
  id: string;
  status: string;
  merchantName: string;
};
