import "server-only";
import { companyRequest, type CompanyJar } from "@/lib/api/company-request.server";
import type { CountsResult, NamedHit, ParcelHit, Scope, SearchResult } from "./search.types";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const MAX_HITS = 5;

function parcel(value: unknown): ParcelHit | null {
  if (!object(value) || !text(value.id) || !uuid.test(value.id) || !text(value.trackingNumber) || !text(value.recipientName) || !text(value.recipientPhone) || !text(value.status)) return null;
  return { id: value.id, trackingNumber: value.trackingNumber, recipientName: value.recipientName, recipientPhone: value.recipientPhone, status: value.status };
}
function named(value: unknown): NamedHit | null {
  if (!object(value) || !text(value.id) || !uuid.test(value.id) || !text(value.name) || !text(value.phone)) return null;
  return { id: value.id, name: value.name, phone: value.phone };
}
/** null stays null (no page for that group); anything else must be a short array of valid rows. */
function group<T>(value: unknown, read: (row: unknown) => T | null): T[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_HITS) return undefined;
  const rows = value.map(read);
  return rows.every((row): row is T => row !== null) ? rows : undefined;
}

/** OD-220: the header search. Fewer than two characters is answered here; the backend is never asked. */
export async function searchForSession(jar: CompanyJar, scope: Scope, term: string): Promise<SearchResult> {
  if (typeof term !== "string" || term.length > 100) return { status: "invalid" };
  if (term.trim().length < 2) return { status: "ready", groups: { parcels: [], merchants: [], drivers: [] } };
  const response = await companyRequest(jar, scope, {
    path: `/search?q=${encodeURIComponent(term)}`,
    method: "GET",
    accountant: true,
    operations: true,
    warehouse: true,
  });
  if (response.status !== "data") return response;
  const parcels = group(response.data.parcels, parcel);
  const merchants = group(response.data.merchants, named);
  const drivers = group(response.data.drivers, named);
  if (parcels === undefined || merchants === undefined || drivers === undefined) return { status: "unavailable" };
  return { status: "ready", groups: { parcels, merchants, drivers } };
}

const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const optionalCount = (value: unknown): value is number | null => value === null || count(value);

/** OD-220: requests waiting for company review, for the header badge (administrators, operations, accountants). */
export async function requestCountsForSession(jar: CompanyJar, scope: Scope): Promise<CountsResult> {
  const response = await companyRequest(jar, scope, { path: "/parcel-requests/counts", method: "GET", accountant: true, operations: true });
  if (response.status !== "data") return response;
  const { parcelChanges, settlements, total } = response.data;
  if (!optionalCount(parcelChanges) || !optionalCount(settlements) || !count(total)) return { status: "unavailable" };
  return { status: "ready", counts: { parcelChanges, settlements, total } };
}
