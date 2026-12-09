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
  /** Parcels currently AT_WAREHOUSE here. */
  heldParcels: number;
  /** Pickup requests still waiting to use this warehouse. */
  openPickups: number;
};
export type WarehouseReceipt = {
  parcelId: string;
  trackingNumber: string | null;
  kind: "AT_WAREHOUSE" | "RETURNED_TO_WAREHOUSE";
  receivedAt: string;
};
export type WarehouseDetail = { warehouse: Warehouse; receipts: WarehouseReceipt[] };
export type WarehouseDetailRequest = { id: string };
export type WarehouseDetailResult =
  | { status: "detail"; data: WarehouseDetail }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "changed"
        | "invalid"
        | "not-found"
        | "unavailable";
    };
/** One open pickup that blocks archiving. */
export type BlockingPickup = { id: string; status: string; merchantName: string };
export type BlockingPickups = { pickups: BlockingPickup[]; total: number };
export type WarehouseStatus = "ACTIVE" | "ARCHIVED";
export type WarehouseQuery = {
  search: string;
  status: WarehouseStatus;
  page: number;
  pageSize: number;
};
export type WarehousePage = {
  items: Warehouse[];
  page: number;
  pageSize: number;
  hasNext: boolean;
};
export type WarehouseScope = { userId: string; companyId: string };
export type WarehouseResult =
  | { status: "list"; data: WarehousePage }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "changed"
        | "invalid"
        | "unavailable";
    };
/** What the form submits: optional text may be blank, and the map pin is both numbers or neither. */
export type WarehouseInput = {
  name: string;
  address: string;
  phone?: string | null;
  contactName?: string | null;
  openingHours?: string | null;
  instructions?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};
/** The complete record sent to the backend: blank optional text becomes null. */
export type NormalizedWarehouseInput = {
  name: string;
  address: string;
  phone: string | null;
  contactName: string | null;
  openingHours: string | null;
  instructions: string | null;
  latitude: number | null;
  longitude: number | null;
};
export type WarehouseWrite =
  | { kind: "create"; input: WarehouseInput }
  | { kind: "edit"; id: string; input: WarehouseInput }
  | { kind: "archive"; id: string; archived: boolean };
export type WarehouseWriteResult =
  | { status: "saved"; data: Warehouse }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "changed"
        | "invalid"
        | "not-found"
        | "conflict"
        | "unavailable"
        | "uncertain";
      /** OD-90/OD-98: set on a 409 refused company-wide (plan limit or read-only). */
      refusal?: import("@/lib/api/company-refusal").CompanyRefusal;
      /** OD-202: set on an archive refused because pickups still use the warehouse. */
      blocking?: BlockingPickups;
      /** OD-201: set on a 409 because another warehouse of the company has this name. */
      duplicateName?: true;
    };

const line = (value: string | null | undefined) => {
  const text = (value ?? "").trim().replace(/\s+/g, " ");
  return text === "" ? null : text;
};
// Mirrors the backend DTO so obvious mistakes are caught before submission.
export function normalizeWarehouseInput(
  input: WarehouseInput,
): NormalizedWarehouseInput {
  const instructions = (input.instructions ?? "").trim();
  return {
    name: input.name.trim().replace(/\s+/g, " "),
    address: input.address.trim().replace(/\s+/g, " "),
    phone: line(input.phone),
    contactName: line(input.contactName),
    openingHours: line(input.openingHours),
    instructions: instructions === "" ? null : instructions,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  };
}
const within = (value: string | null, max: number) =>
  value === null || (typeof value === "string" && value.length <= max);
const coordinate = (value: unknown, limit: number) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
/** True when the optional map pin is both coordinates in range, or neither. */
export function isValidPin(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  if ((latitude ?? null) === null && (longitude ?? null) === null) return true;
  return coordinate(latitude, 90) && coordinate(longitude, 180);
}
export function isValidWarehouseInput(input: NormalizedWarehouseInput): boolean {
  return (
    typeof input.name === "string" &&
    input.name.length >= 2 &&
    input.name.length <= 120 &&
    typeof input.address === "string" &&
    input.address.length >= 5 &&
    input.address.length <= 300 &&
    within(input.phone, 30) &&
    within(input.contactName, 120) &&
    within(input.openingHours, 300) &&
    within(input.instructions, 1000) &&
    isValidPin(input.latitude, input.longitude)
  );
}
