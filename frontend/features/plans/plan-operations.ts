import { record } from "@/features/platform/platform-contract";
import {
  PLAN_DESCRIPTION_MAX,
  PLAN_FILTERS,
  PLAN_LIMITS,
  PLAN_NAME_MAX,
  isPlanLimit,
  isPlanList,
  isPlanResult,
  isGraceDays,
  isGraceSetting,
  type PlanFields,
} from "./plan-contract";

const PLAN_ACTIONS = ["plans", "plan", "createPlan", "versionPlan", "archivePlan", "graceSetting", "saveGraceSetting"] as const;
export const isPlanAction = (value: unknown) => PLAN_ACTIONS.some((action) => action === value);
type Dispatch = { path: string; method: "GET" | "POST" | "PATCH"; body?: unknown };
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const FIELD_KEYS = ["nameAr", "nameEn", "descriptionAr", "descriptionEn", ...PLAN_LIMITS] as const;

const onlyKeys = (input: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(input).every((key) => ["action", "userId", ...allowed].includes(key));
const name = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= PLAN_NAME_MAX;
const description = (value: unknown): value is string | null | undefined =>
  value === undefined || value === null || (typeof value === "string" && value.length <= PLAN_DESCRIPTION_MAX);
const revision = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1;

/** OD-60: only the writable version fields; missing descriptions/limits become `null`. */
function planFields(input: Record<string, unknown>): PlanFields | null {
  const { nameAr, nameEn, descriptionAr, descriptionEn } = input;
  const [maxDrivers, maxStaffUsers, maxMerchants, maxParcelsPerMonth] = PLAN_LIMITS.map((limit) => input[limit] ?? null);
  if (!name(nameAr) || !name(nameEn) || !description(descriptionAr) || !description(descriptionEn)) return null;
  if (!isPlanLimit(maxDrivers) || !isPlanLimit(maxStaffUsers) || !isPlanLimit(maxMerchants) || !isPlanLimit(maxParcelsPerMonth)) return null;
  return {
    nameAr, nameEn,
    descriptionAr: descriptionAr ?? null,
    descriptionEn: descriptionEn ?? null,
    maxDrivers, maxStaffUsers, maxMerchants, maxParcelsPerMonth,
  };
}

/** Maps a validated plan-catalogue operation to its backend request, or `null` when invalid. */
export function planDispatch(input: Record<string, unknown>): Dispatch | null {
  const id = typeof input.id === "string" && uuid.test(input.id) ? input.id : null;
  switch (input.action) {
    case "plans": {
      // UX-01: the plan picker searches on the server; the search is optional and bounded.
      const search = input.search;
      if (!onlyKeys(input, ["status", "search"]) || !PLAN_FILTERS.some((filter) => filter === input.status)) return null;
      if (search !== undefined && (typeof search !== "string" || search.length > 100)) return null;
      return { path: `platform/plans?${new URLSearchParams({ status: String(input.status), ...(search ? { search } : {}) })}`, method: "GET" };
    }
    case "plan":
      return id && onlyKeys(input, ["id"]) ? { path: `platform/plans/${id}`, method: "GET" } : null;
    case "createPlan": {
      const fields = onlyKeys(input, FIELD_KEYS) ? planFields(input) : null;
      return fields ? { path: "platform/plans", method: "POST", body: fields } : null;
    }
    case "versionPlan": {
      const fields = id && revision(input.revision) && onlyKeys(input, ["id", "revision", ...FIELD_KEYS]) ? planFields(input) : null;
      return fields ? { path: `platform/plans/${id}/versions`, method: "POST", body: { ...fields, revision: input.revision } } : null;
    }
    // OD-96: the platform grace length (Plans page, Subscription settings card).
    case "graceSetting":
      return onlyKeys(input, []) ? { path: "platform/settings", method: "GET" } : null;
    case "saveGraceSetting":
      return onlyKeys(input, ["graceDays", "revision"]) && isGraceDays(input.graceDays) &&
        typeof input.revision === "number" && Number.isInteger(input.revision) && input.revision >= 0
        ? { path: "platform/settings", method: "PATCH", body: { graceDays: input.graceDays, revision: input.revision } }
        : null;
    case "archivePlan":
      return id && revision(input.revision) && onlyKeys(input, ["id", "revision"])
        ? { path: `platform/plans/${id}/archive`, method: "POST", body: { revision: input.revision } }
        : null;
    default:
      return null;
  }
}

/** Validates the backend data for a plan operation before it reaches the browser. */
export function validPlanData(action: unknown, data: unknown): boolean {
  if (action === "plans") return isPlanList(data);
  if (action === "plan") return record(data) && Array.isArray(data.versions) && isPlanResult(data);
  if (action === "graceSetting" || action === "saveGraceSetting") return isGraceSetting(data);
  return isPlanResult(data);
}

/** Specific catalogue conflicts keep their own client status (OD-58/OD-60). */
export const planConflicts: Record<string, string> = {
  "Legacy plan is locked": "legacy-locked",
  "Archived plans are read-only": "archived",
};
