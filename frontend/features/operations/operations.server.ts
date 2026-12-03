import "server-only";
import { parcelValidationErrors } from "./parcel-validation";
import { merchantValidationErrors } from "./merchant-validation";
import { planLimitFrom } from "@/lib/api/plan-limit";
import { subscriptionReadOnlyFrom } from "@/lib/api/subscription-read-only";
import {
  getBackendEndpoint,
  readBackendBody,
  requestBackend,
} from "@/lib/api/backend.server";
import {
  accessCookie,
  refreshCookie,
  clearSessionCookies,
  setSessionTokens,
} from "@/lib/auth/cookies.server";
import { resolveSession } from "@/lib/auth/session.server";
import {
  object,
  operationEndpoint,
  parseData,
  scalar,
  writeFields,
  type Operation,
  type Result,
  type Scope,
} from "./operations-contract";

type Jar = Parameters<typeof setSessionTokens>[0] &
  Parameters<typeof clearSessionCookies>[0] & {
    get(name: string): { value: string } | undefined;
  };
const resources = new Set([
  "lookups",
  "config",
  "merchants",
  "parcels",
  "returns",
  "collections",
  "settlements",
  "dashboard",
  "drivers",
  "statement",
  "events",
  "adjustments",
  "statusCounts",
  "merchantCounts",
]);
const queryFields = new Set([
  "kind", "selected", "manufacturer",
  "page",
  "pageSize",
  "search",
  "merchantId",
  "workerId",
  "status",
  "city",
  "from",
  "to",
  "currency",
  "active",
  "activationStatus",
  "group",
  "remitted",
  "sort",
  "direction",
  "reason",
  "collectable",
  "tracking",
  "statuses",
  "unassigned",
  "importantOnly",
]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** BR-107: 1-100 unique parcels, each with a positive revision. */
function validBulkItems(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 100 &&
    new Set(value.map((item) => (object(item) ? item.id : null))).size === value.length &&
    value.every(
      (item) =>
        object(item) &&
        Object.keys(item).length === 2 &&
        typeof item.id === "string" &&
        uuidPattern.test(item.id) &&
        typeof item.revision === "number" &&
        Number.isInteger(item.revision) &&
        item.revision >= 1,
    )
  );
}
function valid(operation: Operation): boolean {
  if (
    !object(operation) ||
    !resources.has(operation.resource) ||
    !operationEndpoint(operation)
  )
    return false;
  const bulk = operation.resource === "parcels" && operation.action === "bulkAssignment";
  if (bulk && !(object(operation.input) && validBulkItems(operation.input.items)))
    return false;
  if (
    operation.input !== undefined &&
    (!object(operation.input) ||
      Object.entries(operation.input).length > 40 ||
      !Object.entries(operation.input).every(
        ([key, value]) =>
          (bulk && key === "items") ||
          (scalar(value) && (typeof value !== "string" || value.length <= 4000)),
      ))
  )
    return false;
  if (
    operation.query !== undefined &&
    (!object(operation.query) ||
      !Object.entries(operation.query).every(
        ([key, value]) =>
          queryFields.has(key) &&
          typeof value === "string" &&
          value.length <= (key === "statuses" ? 400 : 160),
      ))
  )
    return false;
  return true;
}

export async function operationsForSession(
  jar: Jar,
  scope: Scope,
  operation: Operation,
): Promise<Result> {
  if (!valid(operation)) return { status: "invalid" };
  const access = jar.get(accessCookie)?.value;
  const session = await resolveSession({
    access,
    refresh: jar.get(refreshCookie)?.value,
  });
  if (session.status === "unauthenticated") {
    clearSessionCookies(jar);
    return { status: "unauthenticated" };
  }
  if (session.status === "refresh-rejected") return { status: "changed" };
  if (session.tokens) setSessionTokens(jar, session.tokens);
  if (session.status !== "ready") return { status: "unavailable" };
  if (
    !["COMPANY_ADMIN", "ACCOUNTANT", "OPERATIONS", "WAREHOUSE"].includes(
      session.user.role,
    ) ||
    !session.user.company
  )
    return { status: "forbidden" };
  if (
    !scope ||
    session.user.id !== scope.userId ||
    session.user.orgId !== scope.companyId
  )
    return { status: "changed" };
  const bearer = session.tokens?.accessToken ?? access;
  if (!bearer) return { status: "unavailable" };
  const writing = Boolean(operation.action && operation.action !== "preview");
  let dispatched = false;
  try {
    const path = operationEndpoint(operation);
    const endpoint = path ? getBackendEndpoint(path) : null;
    if (!endpoint) return { status: "unavailable" };
    for (const [key, value] of Object.entries(operation.query ?? {}))
      if (value) endpoint.searchParams.set(key, value);
    dispatched = true;
    const response = await requestBackend(endpoint, {
      method:
        operation.action === "edit"
          ? "PATCH"
          : operation.action
            ? "POST"
            : "GET",
      bearer,
      expectedCompany: session.user.orgId ?? undefined,
      ...(operation.action ? { body: writeFields(operation) } : {}),
    });
    if (response.status === 401) {
      clearSessionCookies(jar);
      return { status: "unauthenticated" };
    }
    if (response.status === 400) {
      const body = operation.resource === "parcels" || operation.resource === "merchants" ? await readBackendBody(response) : null;
      const fieldErrors = operation.resource === "parcels" ? parcelValidationErrors(body) : operation.resource === "merchants" ? merchantValidationErrors(body) : {};
      return { status: "invalid", ...(Object.keys(fieldErrors).length ? { fieldErrors } : {}) };
    }
    if (response.status === 403) return { status: "forbidden" };
    if (response.status === 404) return { status: "not-found" };
    if (response.status === 409) {
      // OD-98: a read-only refusal and OD-90: a plan-limit refusal; other conflicts keep their meaning.
      const conflict = writing ? await readBackendBody(response) : null;
      const readOnly = subscriptionReadOnlyFrom(conflict);
      if (readOnly) return { status: "conflict", readOnly };
      const planLimit = planLimitFrom(conflict);
      return planLimit ? { status: "conflict", planLimit } : { status: "conflict" };
    }
    if (!response.ok) return { status: writing ? "uncertain" : "unavailable" };
    const envelope = await readBackendBody(response);
    if (
      !object(envelope) ||
      envelope.success !== true ||
      !object(envelope.data)
    )
      return { status: writing ? "uncertain" : "unavailable" };
    if (envelope.data.companyId !== scope.companyId)
      return { status: "changed" };
    const data = parseData(operation, envelope.data, scope.companyId, session.user.role === "OPERATIONS");
    return data
      ? { status: "ready", data }
      : { status: writing ? "uncertain" : "unavailable" };
  } catch {
    return { status: writing && dispatched ? "uncertain" : "unavailable" };
  }
}
