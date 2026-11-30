import type { TranslationKey } from "@/lib/i18n";

/**
 * OD-26: statuses a parcel can currently enter, in the backend stage order
 * (`parcel-stages.ts` REACHABLE_STATUSES). Legacy statuses stay readable in
 * rows but are never offered as filter choices.
 */
export const PARCEL_LIST_STATUSES = [
  "CREATED",
  "RECEIVED_FROM_MERCHANT",
  "AT_WAREHOUSE",
  "ASSIGNED",
  "OUT_FOR_DELIVERY",
  "FAILED_DELIVERY",
  "DELIVERED",
  "RETURN_IN_PROGRESS",
  "RETURNED_TO_WAREHOUSE",
  "RETURNED_TO_MERCHANT",
  "CANCELLED",
] as const;
export type ParcelListStatus = (typeof PARCEL_LIST_STATUSES)[number];

/** Presentation grouping of the status filter by operational stage. */
export const PARCEL_STATUS_GROUPS: { label: TranslationKey; statuses: ParcelListStatus[] }[] = [
  { label: "Intake", statuses: ["CREATED", "RECEIVED_FROM_MERCHANT", "AT_WAREHOUSE"] },
  { label: "Delivery", statuses: ["ASSIGNED", "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED"] },
  { label: "Returns", statuses: ["RETURN_IN_PROGRESS", "RETURNED_TO_WAREHOUSE", "RETURNED_TO_MERCHANT"] },
  { label: "Closed", statuses: ["CANCELLED"] },
];

/** Sort keys the backend list accepts that the table exposes. */
export const PARCEL_LIST_SORTS = ["createdAt", "trackingNumber", "city", "status"] as const;
export type ParcelListSort = (typeof PARCEL_LIST_SORTS)[number];
export const PARCEL_PAGE_SIZE = 25;

export type ParcelListFilters = {
  statuses: ParcelListStatus[];
  merchantId: string;
  workerId: string;
  city: string;
  from: string;
  to: string;
  sort: ParcelListSort;
  direction: "asc" | "desc";
  page: number;
};

const textFilters = ["merchantId", "workerId", "city", "from", "to"] as const;
const isStatus = (value: string): value is ParcelListStatus =>
  (PARCEL_LIST_STATUSES as readonly string[]).includes(value);
const isSort = (value: string): value is ParcelListSort =>
  (PARCEL_LIST_SORTS as readonly string[]).includes(value);

export function readParcelListFilters(params: URLSearchParams): ParcelListFilters {
  const statuses = [
    ...new Set((params.get("statuses") ?? "").split(",").map((value) => value.trim()).filter(isStatus)),
  ];
  const sort = params.get("sort") ?? "";
  const page = Number(params.get("page") ?? "1");
  const filters: ParcelListFilters = {
    statuses: PARCEL_LIST_STATUSES.filter((status) => statuses.includes(status)),
    merchantId: "",
    workerId: "",
    city: "",
    from: "",
    to: "",
    sort: isSort(sort) ? sort : "createdAt",
    direction: params.get("direction") === "asc" ? "asc" : "desc",
    page: Number.isInteger(page) && page > 0 && page <= 100000 ? page : 1,
  };
  for (const key of textFilters) filters[key] = (params.get(key) ?? "").trim().slice(0, 100);
  return filters;
}

function sharedQuery(filters: ParcelListFilters, search: string) {
  const query: Record<string, string> = {};
  for (const key of textFilters) if (filters[key]) query[key] = filters[key];
  if (search) query.search = search;
  return query;
}
/** Backend list query (GET /parcels). */
export function listQuery(filters: ParcelListFilters, search: string): Record<string, string> {
  return {
    ...(filters.statuses.length ? { statuses: filters.statuses.join(",") } : {}),
    ...sharedQuery(filters, ""),
    sort: filters.sort,
    direction: filters.direction,
    page: String(filters.page),
    pageSize: String(PARCEL_PAGE_SIZE),
    ...(search ? { search } : {}),
  };
}
/** Tab counts use every list filter except the status choice itself. */
export function countsQuery(filters: ParcelListFilters, search: string): Record<string, string> {
  return sharedQuery(filters, search);
}
/** Shareable URL; defaults are omitted. */
export function parcelListHref(path: string, filters: ParcelListFilters, search: string): string {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (filters.statuses.length) params.set("statuses", filters.statuses.join(","));
  for (const key of textFilters) if (filters[key]) params.set(key, filters[key]);
  if (filters.sort !== "createdAt") params.set("sort", filters.sort);
  if (filters.direction !== "desc") params.set("direction", filters.direction);
  if (filters.page > 1) params.set("page", String(filters.page));
  return `${path}${params.size ? `?${params}` : ""}`;
}

export type BulkFailureReason = "stale" | "state" | "custody" | "not-found" | "forbidden" | "other";
/** Maps a per-parcel backend error to a safe, localized reason; raw text is never shown. */
export function bulkFailureReason(error: { statusCode: number; message: string }): BulkFailureReason {
  if (error.statusCode === 404) return "not-found";
  if (error.statusCode === 403) return "forbidden";
  if (error.statusCode !== 409) return "other";
  if (/record changed/i.test(error.message)) return "stale";
  if (/handback/i.test(error.message)) return "custody";
  if (/cannot be assigned/i.test(error.message)) return "state";
  return "other";
}
export const bulkFailureMessages: Record<BulkFailureReason, TranslationKey> = {
  stale: "The parcel changed since the list loaded. Refresh and try again.",
  state: "This parcel can't be assigned in its current status.",
  custody: "Record the current driver's handback before reassigning.",
  "not-found": "This parcel was not found in your company.",
  forbidden: "Your account cannot assign this parcel.",
  other: "The parcel could not be assigned. Refresh and try again.",
};
