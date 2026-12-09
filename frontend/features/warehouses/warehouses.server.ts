import "server-only";
import {
  getBackendEndpoint,
  readBackendBody,
  requestBackend,
} from "@/lib/api/backend.server";
import { companyConflict } from "@/lib/api/company-refusal.server";
import {
  accessCookie,
  refreshCookie,
  clearSessionCookies,
  setSessionTokens,
} from "@/lib/auth/cookies.server";
import { resolveSession } from "@/lib/auth/session.server";
import {
  isValidWarehouseInput,
  normalizeWarehouseInput,
} from "./warehouses.types";
import { isValidPin } from "./warehouses.types";
import type {
  BlockingPickups,
  NormalizedWarehouseInput,
  Warehouse,
  WarehouseDetailRequest,
  WarehouseDetailResult,
  WarehouseQuery,
  WarehouseReceipt,
  WarehouseResult,
  WarehouseScope,
  WarehouseWrite,
  WarehouseWriteResult,
} from "./warehouses.types";

type SessionCookies = Parameters<typeof setSessionTokens>[0] &
  Parameters<typeof clearSessionCookies>[0] & {
    get(name: string): { value: string } | undefined;
  };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}
function validQuery(query: WarehouseQuery): boolean {
  return (
    object(query) &&
    typeof query.search === "string" &&
    query.search.length <= 100 &&
    (query.status === "ACTIVE" || query.status === "ARCHIVED") &&
    Number.isInteger(query.page) &&
    query.page >= 1 &&
    query.page <= 10000 &&
    Number.isInteger(query.pageSize) &&
    query.pageSize >= 1 &&
    query.pageSize <= 50
  );
}
const nullableText = (value: unknown): value is string | null =>
  value === null || typeof value === "string";
const nullableNumber = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value));
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
function parseWarehouse(value: unknown): Warehouse | null {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    typeof value.name !== "string" ||
    typeof value.address !== "string" ||
    typeof value.archived !== "boolean" ||
    !nullableText(value.phone) ||
    !nullableText(value.contactName) ||
    !nullableText(value.openingHours) ||
    !nullableText(value.instructions) ||
    !nullableNumber(value.latitude) ||
    !nullableNumber(value.longitude) ||
    !isValidPin(value.latitude, value.longitude) ||
    !count(value.heldParcels) ||
    !count(value.openPickups)
  )
    return null;
  return {
    id: value.id,
    name: value.name,
    address: value.address,
    archived: value.archived,
    phone: value.phone,
    contactName: value.contactName,
    openingHours: value.openingHours,
    instructions: value.instructions,
    latitude: value.latitude,
    longitude: value.longitude,
    heldParcels: value.heldParcels,
    openPickups: value.openPickups,
  };
}
function parseReceipt(value: unknown): WarehouseReceipt | null {
  if (
    !object(value) ||
    typeof value.parcelId !== "string" ||
    !uuid.test(value.parcelId) ||
    !(value.trackingNumber === null || typeof value.trackingNumber === "string") ||
    (value.kind !== "AT_WAREHOUSE" && value.kind !== "RETURNED_TO_WAREHOUSE") ||
    typeof value.receivedAt !== "string" ||
    Number.isNaN(Date.parse(value.receivedAt))
  )
    return null;
  return {
    parcelId: value.parcelId,
    trackingNumber: value.trackingNumber,
    kind: value.kind,
    receivedAt: value.receivedAt,
  };
}
const PICKUP_STATUSES = ["REQUESTED", "PROPOSED", "CONFIRMED"];
// OD-202: only a well-formed archive refusal is shown; anything else stays a plain conflict.
function parseBlocking(body: unknown): BlockingPickups | null {
  if (!object(body) || body.code !== "WAREHOUSE_OPEN_PICKUPS") return null;
  const details = body.details;
  if (!object(details) || !Array.isArray(details.pickups) || !count(details.total))
    return null;
  const pickups: BlockingPickups["pickups"] = [];
  for (const item of details.pickups) {
    if (
      !object(item) ||
      typeof item.id !== "string" ||
      !uuid.test(item.id) ||
      typeof item.status !== "string" ||
      !PICKUP_STATUSES.includes(item.status) ||
      typeof item.merchantName !== "string"
    )
      return null;
    pickups.push({ id: item.id, status: item.status, merchantName: item.merchantName });
  }
  return { pickups, total: details.total };
}

type AuthorizedSession =
  | { status: "ready"; bearer: string; companyId: string }
  | { status: "unauthenticated" | "forbidden" | "changed" | "unavailable" };

async function authorizeWarehouseSession(
  jar: SessionCookies,
  expected: WarehouseScope,
  write = false,
): Promise<AuthorizedSession> {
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
    (write
      ? session.user.role !== "COMPANY_ADMIN"
      : !["COMPANY_ADMIN", "OPERATIONS", "WAREHOUSE"].includes(
          session.user.role,
        )) ||
    !session.user.company ||
    !session.user.orgId
  )
    return { status: "forbidden" };
  // Submitted identity is only a stale-context veto. The JWT selects all scope.
  if (
    !expected ||
    session.user.id !== expected.userId ||
    session.user.orgId !== expected.companyId
  )
    return { status: "changed" };
  const bearer = session.tokens?.accessToken ?? access;
  if (!bearer) return { status: "unavailable" };
  return { status: "ready", bearer, companyId: session.user.orgId };
}

export async function readWarehousesForSession(
  jar: SessionCookies,
  expected: WarehouseScope,
  query: WarehouseQuery,
): Promise<WarehouseResult> {
  if (!validQuery(query)) return { status: "invalid" };
  const authorized = await authorizeWarehouseSession(jar, expected);
  if (authorized.status !== "ready") return authorized;
  const { bearer, companyId } = authorized;
  try {
    const endpoint = getBackendEndpoint("warehouses");
    if (!endpoint) return { status: "unavailable" };
    endpoint.searchParams.set("status", query.status);
    endpoint.searchParams.set("page", String(query.page));
    endpoint.searchParams.set("pageSize", String(query.pageSize));
    if (query.search.trim())
      endpoint.searchParams.set("search", query.search.trim());
    const response = await requestBackend(endpoint, { method: "GET", bearer });
    if (response.status === 401) {
      clearSessionCookies(jar);
      return { status: "unauthenticated" };
    }
    if (response.status === 403) return { status: "forbidden" };
    if (response.status === 400) return { status: "invalid" };
    if (!response.ok) return { status: "unavailable" };
    const body = await readBackendBody(response);
    if (!object(body) || body.success !== true)
      return { status: "unavailable" };
    const data = body.data;
    if (!object(data) || typeof data.companyId !== "string" || !data.companyId)
      return { status: "unavailable" };
    if (data.companyId !== companyId) return { status: "changed" };
    if (
      !Array.isArray(data.items) ||
      data.items.length > query.pageSize ||
      data.page !== query.page ||
      data.pageSize !== query.pageSize ||
      typeof data.hasNext !== "boolean"
    )
      return { status: "unavailable" };
    const items: Warehouse[] = [];
    for (const item of data.items) {
      const parsed = parseWarehouse(item);
      if (!parsed || parsed.archived !== (query.status === "ARCHIVED"))
        return { status: "unavailable" };
      items.push(parsed);
    }
    return {
      status: "list",
      data: {
        items,
        page: query.page,
        pageSize: query.pageSize,
        hasNext: data.hasNext,
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function readWarehouseDetailForSession(
  jar: SessionCookies,
  expected: WarehouseScope,
  request: WarehouseDetailRequest,
): Promise<WarehouseDetailResult> {
  if (!object(request) || typeof request.id !== "string" || !uuid.test(request.id))
    return { status: "invalid" };
  const authorized = await authorizeWarehouseSession(jar, expected);
  if (authorized.status !== "ready") return authorized;
  const { bearer, companyId } = authorized;
  try {
    const endpoint = getBackendEndpoint(`warehouses/${request.id}`);
    if (!endpoint) return { status: "unavailable" };
    const response = await requestBackend(endpoint, { method: "GET", bearer });
    if (response.status === 401) {
      clearSessionCookies(jar);
      return { status: "unauthenticated" };
    }
    if (response.status === 403) return { status: "forbidden" };
    if (response.status === 404) return { status: "not-found" };
    if (response.status === 400) return { status: "invalid" };
    if (!response.ok) return { status: "unavailable" };
    const body = await readBackendBody(response);
    if (!object(body) || body.success !== true || !object(body.data))
      return { status: "unavailable" };
    const data = body.data;
    if (typeof data.companyId !== "string" || !data.companyId)
      return { status: "unavailable" };
    if (data.companyId !== companyId) return { status: "changed" };
    const warehouse = parseWarehouse(data.warehouse);
    if (!warehouse || warehouse.id !== request.id || !Array.isArray(data.receipts))
      return { status: "unavailable" };
    const receipts: WarehouseReceipt[] = [];
    for (const item of data.receipts) {
      const parsed = parseReceipt(item);
      if (!parsed) return { status: "unavailable" };
      receipts.push(parsed);
    }
    return { status: "detail", data: { warehouse, receipts } };
  } catch {
    return { status: "unavailable" };
  }
}

const optionalText = (value: unknown) =>
  value === undefined || value === null || typeof value === "string";
const optionalNumber = (value: unknown) =>
  value === undefined || value === null || typeof value === "number";
type ValidWrite =
  | { kind: "create"; input: NormalizedWarehouseInput }
  | { kind: "edit"; id: string; input: NormalizedWarehouseInput }
  | { kind: "archive"; id: string; archived: boolean };
function validWrite(operation: WarehouseWrite): ValidWrite | null {
  if (!object(operation)) return null;
  if (operation.kind === "create" || operation.kind === "edit") {
    if (
      !object(operation.input) ||
      typeof operation.input.name !== "string" ||
      typeof operation.input.address !== "string" ||
      !optionalText(operation.input.phone) ||
      !optionalText(operation.input.contactName) ||
      !optionalText(operation.input.openingHours) ||
      !optionalText(operation.input.instructions) ||
      !optionalNumber(operation.input.latitude) ||
      !optionalNumber(operation.input.longitude)
    )
      return null;
    const input = normalizeWarehouseInput(operation.input);
    if (!isValidWarehouseInput(input)) return null;
    if (operation.kind === "create") return { kind: "create", input };
    return typeof operation.id === "string" && uuid.test(operation.id)
      ? { kind: "edit", id: operation.id, input }
      : null;
  }
  if (
    operation.kind === "archive" &&
    typeof operation.id === "string" &&
    uuid.test(operation.id) &&
    typeof operation.archived === "boolean"
  )
    return { kind: "archive", id: operation.id, archived: operation.archived };
  return null;
}

export async function writeWarehouseForSession(
  jar: SessionCookies,
  expected: WarehouseScope,
  submitted: WarehouseWrite,
): Promise<WarehouseWriteResult> {
  const operation = validWrite(submitted);
  if (!operation) return { status: "invalid" };
  const authorized = await authorizeWarehouseSession(jar, expected, true);
  if (authorized.status !== "ready") return authorized;
  const { bearer, companyId } = authorized;
  let dispatched = false;
  try {
    const endpoint = getBackendEndpoint(
      operation.kind === "create"
        ? "warehouses"
        : operation.kind === "edit"
          ? `warehouses/${operation.id}`
          : `warehouses/${operation.id}/archive`,
    );
    if (!endpoint) return { status: "unavailable" };
    dispatched = true;
    const response = await requestBackend(endpoint, {
      method:
        operation.kind === "create"
          ? "POST"
          : operation.kind === "edit"
            ? "PATCH"
            : "PUT",
      body:
        operation.kind === "archive"
          ? { archived: operation.archived }
          : operation.input,
      bearer,
      expectedCompany: companyId,
    });
    if (response.status === 401) {
      clearSessionCookies(jar);
      return { status: "unauthenticated" };
    }
    if (response.status === 403) return { status: "forbidden" };
    if (response.status === 400) return { status: "invalid" };
    if (response.status === 404 && operation.kind !== "create")
      return { status: "not-found" };
    if (response.status === 409) {
      const copy = response.clone();
      const conflict = await companyConflict(response);
      if (conflict.refusal) return conflict;
      const detail = await readBackendBody(copy);
      const blocking = operation.kind === "archive" ? parseBlocking(detail) : null;
      if (blocking) return { status: "conflict", blocking };
      if (
        operation.kind !== "archive" &&
        object(detail) &&
        detail.code === "WAREHOUSE_NAME_TAKEN"
      )
        return { status: "conflict", duplicateName: true };
      return conflict;
    }
    if (!response.ok) return { status: "uncertain" };
    const body = await readBackendBody(response);
    if (!object(body) || body.success !== true || !object(body.data))
      return { status: "uncertain" };
    if (body.data.companyId !== companyId) return { status: "changed" };
    const warehouse = parseWarehouse(body.data.warehouse);
    if (
      !warehouse ||
      (operation.kind !== "create" && warehouse.id !== operation.id)
    )
      return { status: "uncertain" };
    return { status: "saved", data: warehouse };
  } catch {
    return { status: dispatched ? "uncertain" : "unavailable" };
  }
}
