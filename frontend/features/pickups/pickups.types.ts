export type Scope = { userId: string; companyId: string };
export const PICKUP_STATUSES = ["REQUESTED", "PROPOSED", "CONFIRMED", "RECEIVED", "CANCELLED"] as const;
export type PickupStatus = (typeof PICKUP_STATUSES)[number];
export function isPickupStatus(value: string): value is PickupStatus {
  return PICKUP_STATUSES.some((status) => status === value);
}
export type Pickup = {
  id: string;
  companyId: string;
  merchantId: string;
  method: "COMPANY_PICKUP" | "WAREHOUSE_DROPOFF";
  status: PickupStatus;
  revision: number;
  pickupAddress: string;
  notes: string | null;
  preferredFrom: string | null;
  preferredTo: string | null;
  proposedFrom: string | null;
  proposedTo: string | null;
  confirmedFrom: string | null;
  confirmedTo: string | null;
  workerId: string | null;
  warehouseId: string | null;
  parcels?: {
    id: string;
    shipmentId: string;
    receipt: string;
    receiptNotes: string | null;
  }[];
};
/** Company list row: names instead of ids, and the actions the server allows (OD-42). */
export type PickupRow = Pickup & {
  merchantName: string | null;
  driverName: string | null;
  parcelCount: number;
  actions: { review: boolean; receive: boolean };
};
export type Review = {
  revision: number;
  action: "CONFIRM" | "PROPOSE" | "CANCEL";
  from?: string;
  to?: string;
  workerId?: string;
  warehouseId?: string;
  reason?: string;
};
export type Receipts = {
  revision: number;
  parcels: {
    parcelId: string;
    receipt: "RECEIVED" | "MISSING" | "DISCREPANT";
    notes?: string;
  }[];
};
export type PickupOperation =
  | { action: "list"; page: number; status?: PickupStatus; search?: string }
  | { action: "counts"; search?: string }
  | { action: "detail"; id: string }
  | { action: "review"; id: string; input: Review }
  | { action: "receipts"; id: string; input: Receipts };
export type Failure =
  | "unauthenticated"
  | "changed"
  | "forbidden"
  | "invalid"
  | "not-found"
  | "conflict"
  | "unavailable"
  | "uncertain";
export type PickupResult =
  | { status: Failure; refusal?: import("@/lib/api/company-refusal").CompanyRefusal }
  | { status: "ready"; items: PickupRow[]; hasNext: boolean }
  | { status: "counts"; total: number; counts: Record<PickupStatus, number> }
  | { status: "detail"; pickup: Pickup };
