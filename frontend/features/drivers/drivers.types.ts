import type { PlanLimit } from "@/lib/api/plan-limit";
export const driverStatusLabels = {
  ACTIVE: "Active",
  OFFLINE: "Offline",
  ON_BREAK: "On break",
  SUSPENDED: "Suspended",
};
export type DriverStatus = keyof typeof driverStatusLabels;
export function isDriverStatus(value: unknown): value is DriverStatus {
  return (
    value === "ACTIVE" ||
    value === "OFFLINE" ||
    value === "ON_BREAK" ||
    value === "SUSPENDED"
  );
}
/** OD-44/OD-38: every permitted role gets the account state; the live `status` is sent to Company Admin only. */
export type DriverAccountState = "ACTIVE" | "SUSPENDED";
export type Driver = {
  id: string;
  name: string;
  phone: string;
  accountState: DriverAccountState;
  status?: DriverStatus;
  vehicle: DriverVehicle | null;
};
export type DriverVehicle = {
  manufacturer?: string | null;
  model?: string | null;
  id: string;
  type: "MOTORCYCLE" | "CAR" | "VAN" | "TRUCK";
  plateNumber: string;
};
/** OD-44 account-state tabs; they overlap, so each is a filter. */
export const DRIVER_LIST_GROUPS = ["ACTIVE", "SUSPENDED", "NO_VEHICLE", "APP_NOT_ACTIVATED"] as const;
export type DriverListGroup = (typeof DRIVER_LIST_GROUPS)[number];
export function isDriverListGroup(value: unknown): value is DriverListGroup {
  return typeof value === "string" && (DRIVER_LIST_GROUPS as readonly string[]).includes(value);
}
/** Live badge, sent by the server only to Company Admin (OD-44/OD-38). */
export type DriverPresence = "ONLINE" | "ON_BREAK" | "OFFLINE";
export type DriverListItem = Driver & {
  appActivated: boolean;
  /** Open parcels the driver holds now. */
  workload: { assigned: number; outForDelivery: number };
  /** Absent for roles that may not see it; null while suspended. */
  presence?: DriverPresence | null;
};
export type DriverCounts = { total: number; counts: Record<DriverListGroup, number> };
export type DriverQuery = { search: string; page: number; pageSize: number; group?: DriverListGroup };
export type DriverPage = {
  items: DriverListItem[];
  page: number;
  pageSize: number;
  hasNext: boolean;
};
export type DriverScope = { userId: string; companyId: string };
export type DriverRequest =
  | { kind: "list"; query: DriverQuery }
  | { kind: "counts"; search: string }
  | { kind: "detail"; id: string };
export type DriverResult =
  | { status: "list"; data: DriverPage }
  | { status: "counts"; data: DriverCounts }
  | { status: "detail"; data: Driver }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "changed"
        | "invalid"
        | "not-found"
        | "unavailable";
    };
export type DriverInput = { name: string; phone: string };
export type DriverPhoneCheckResult =
  | { status: "ready"; duplicate: boolean }
  | { status: "unauthenticated" | "forbidden" | "changed" | "invalid" | "not-found" | "unavailable" };
export type DriverWrite =
  | { kind: "create"; input: DriverInput }
  | { kind: "edit"; id: string; input: DriverInput }
  | { kind: "suspension"; id: string; suspended: boolean; reason?: string };
export type DriverWriteResult =
  | { status: "saved"; data: Driver }
  | {
      status:
        | "unauthenticated"
        | "forbidden"
        | "changed"
        | "invalid"
        | "not-found"
        | "unavailable"
        | "uncertain"
        | "conflict";
      /** OD-90: set on a 409 refused by the company's plan limit. */
      planLimit?: PlanLimit;
      /** OD-98: set on a 409 refused because the company subscription is read-only. */
      readOnly?: import("@/lib/api/subscription-read-only").SubscriptionReadOnly;
    };
// Mirrors the backend DTO so obvious mistakes are caught before submission.
export const driverPhonePattern = /^\+?[0-9][0-9 ()-]{5,38}[0-9]$/;
export function normalizeDriverInput(input: DriverInput): DriverInput {
  return {
    name: input.name.trim().replace(/\s+/g, " "),
    phone: input.phone.trim().replace(/\s+/g, " "),
  };
}
export function isValidDriverInput(input: DriverInput): boolean {
  return (
    input.name.length >= 2 &&
    input.name.length <= 150 &&
    input.phone.length <= 40 &&
    driverPhonePattern.test(input.phone)
  );
}
