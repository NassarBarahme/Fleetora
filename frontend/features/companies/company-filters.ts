import { SUBSCRIPTION_PHASES, type SubscriptionPhase } from "@/lib/auth/session.types";

/** Platform company list: subscription phase, expiry window, near plan limit and sort (URL <-> API). */
export const EXPIRY_WINDOWS = [7, 30, 60] as const;
type Window = (typeof EXPIRY_WINDOWS)[number];
type Copy = [string, string];

export const SORT_OPTIONS = [
  { value: "", label: ["Newest first", "الأحدث أولًا"] },
  { value: "oldest", label: ["Oldest first", "الأقدم أولًا"] },
  { value: "name-asc", label: ["Name A–Z", "الاسم من أ إلى ي"] },
  { value: "name-desc", label: ["Name Z–A", "الاسم من ي إلى أ"] },
  { value: "expires-asc", label: ["Subscription ends soonest", "الأقرب انتهاءً للاشتراك"] },
  { value: "expires-desc", label: ["Subscription ends latest", "الأبعد انتهاءً للاشتراك"] },
] as const satisfies readonly { value: string; label: Copy }[];
export type SortValue = (typeof SORT_OPTIONS)[number]["value"];
const API_SORT: Record<Exclude<SortValue, "">, { sort: "name" | "createdAt" | "expiresAt"; direction: "asc" | "desc" }> = {
  oldest: { sort: "createdAt", direction: "asc" },
  "name-asc": { sort: "name", direction: "asc" },
  "name-desc": { sort: "name", direction: "desc" },
  "expires-asc": { sort: "expiresAt", direction: "asc" },
  "expires-desc": { sort: "expiresAt", direction: "desc" },
};

export type SubscriptionFilters = { phase: SubscriptionPhase | ""; expires: 0 | Window; near: boolean; sort: SortValue };
const isPhase = (value: string | null): value is SubscriptionPhase => SUBSCRIPTION_PHASES.some((phase) => phase === value);
const isSort = (value: string | null): value is SortValue => SORT_OPTIONS.some((option) => option.value === value);
const isWindow = (value: number): value is Window => EXPIRY_WINDOWS.some((days) => days === value);

export const parsePhase = (value: string | null): SubscriptionFilters["phase"] => (isPhase(value) ? value : "");
export const parseWindow = (value: string | null): SubscriptionFilters["expires"] => (isWindow(Number(value)) ? (Number(value) as Window) : 0);
export const parseSort = (value: string | null): SortValue => (isSort(value) ? value : "");

/** Invalid URL values are ignored, never sent. */
export function readFilters(params: { get(name: string): string | null }): SubscriptionFilters {
  return { phase: parsePhase(params.get("phase")), expires: parseWindow(params.get("expires")), near: params.get("near") === "1", sort: parseSort(params.get("sort")) };
}

export function writeFilters(url: URL, filters: SubscriptionFilters) {
  const set = (key: string, value: string) => { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); };
  set("phase", filters.phase);
  set("expires", filters.expires ? String(filters.expires) : "");
  set("near", filters.near ? "1" : "");
  set("sort", filters.sort);
}

/** The optional part of the `companies` request. */
export function filterRequest(filters: SubscriptionFilters): Record<string, unknown> {
  return {
    ...(filters.phase ? { phase: filters.phase } : {}),
    ...(filters.expires ? { expiresWithinDays: filters.expires } : {}),
    ...(filters.near ? { nearLimit: true } : {}),
    ...(filters.sort ? API_SORT[filters.sort] : {}),
  };
}

/** BFF: validates the optional filters of a `companies` request and returns the backend query entries, or null. */
export function companiesQuery(input: Record<string, unknown>): Record<string, string> | null {
  const out: Record<string, string> = {};
  if (input.phase !== undefined) {
    if (typeof input.phase !== "string" || !isPhase(input.phase)) return null;
    out.phase = input.phase;
  }
  if (input.expiresWithinDays !== undefined) {
    if (typeof input.expiresWithinDays !== "number" || !isWindow(input.expiresWithinDays)) return null;
    out.expiresWithinDays = String(input.expiresWithinDays);
  }
  if (input.nearLimit !== undefined) {
    if (input.nearLimit !== true) return null;
    out.nearLimit = "true";
  }
  if (input.sort !== undefined) {
    if (input.sort !== "name" && input.sort !== "createdAt" && input.sort !== "expiresAt") return null;
    out.sort = input.sort;
  }
  if (input.direction !== undefined) {
    if (input.direction !== "asc" && input.direction !== "desc") return null;
    out.direction = input.direction;
  }
  return out;
}
