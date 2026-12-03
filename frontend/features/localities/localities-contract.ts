import { object, type Failure, type Scope } from "@/features/operations/operations-contract";
export type { Scope };

/** OD-105 platform locality (backend reference list seeded from ps-localities.v1). */
export type Locality = {
  id: string;
  nameAr: string;
  nameEn: string;
  governorate: string;
  governorateAr: string;
  governorateEn: string;
  region: "west-bank" | "jerusalem" | "gaza";
  latitude: number;
  longitude: number;
};
export type LocalityOperation =
  | { kind: "search"; search: string; selected?: string }
  | { kind: "nearest"; latitude: number; longitude: number }
  | { kind: "match"; name: string };
export type LocalityData =
  | { kind: "search"; items: Locality[]; selected: Locality | null }
  | { kind: "nearest"; locality: Locality | null; distanceKm: number | null }
  | { kind: "match"; locality: Locality | null };
export type LocalityResult = { status: Failure } | { status: "ready"; data: LocalityData };

export const LOCALITY_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const localityId = (value: unknown): value is string => typeof value === "string" && value.length <= 80 && LOCALITY_ID.test(value);
const name = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const only = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).every(key => fields.includes(key));
const finite = (value: unknown, limit: number): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
const REGIONS = ["west-bank", "jerusalem", "gaza"] as const;
const region = (value: unknown): value is Locality["region"] => REGIONS.some(item => item === value);

/** Backend path for a validated read; null for anything else. */
export function prepareLocalityOperation(value: unknown): string | null {
  if (!object(value)) return null;
  if (value.kind === "search" && only(value, ["kind", "search", "selected"]) && typeof value.search === "string" && value.search.length <= 100 &&
    (value.selected === undefined || localityId(value.selected))) {
    const query = new URLSearchParams();
    if (value.search.trim()) query.set("search", value.search);
    if (typeof value.selected === "string") query.set("selected", value.selected);
    const text = query.toString();
    return `localities${text ? `?${text}` : ""}`;
  }
  if (value.kind === "nearest" && only(value, ["kind", "latitude", "longitude"]) && finite(value.latitude, 90) && finite(value.longitude, 180))
    return `localities/nearest?latitude=${value.latitude}&longitude=${value.longitude}`;
  if (value.kind === "match" && only(value, ["kind", "name"]) && name(value.name, 160))
    return `localities/match?name=${encodeURIComponent(value.name.trim())}`;
  return null;
}

export function parseLocality(value: unknown): Locality | null {
  if (!object(value) || !localityId(value.id) || !name(value.nameAr, 120) || !name(value.nameEn, 120) || !name(value.governorate, 60) ||
    !name(value.governorateAr, 120) || !name(value.governorateEn, 120) || !region(value.region) || !finite(value.latitude, 90) || !finite(value.longitude, 180))
    return null;
  return {
    id: value.id, nameAr: value.nameAr, nameEn: value.nameEn, governorate: value.governorate,
    governorateAr: value.governorateAr, governorateEn: value.governorateEn, region: value.region,
    latitude: value.latitude, longitude: value.longitude,
  };
}
const nullable = (value: unknown): Locality | null | undefined => value === null ? null : parseLocality(value) ?? undefined;

export function parseLocalityData(operation: LocalityOperation, value: unknown): LocalityData | null {
  if (!object(value)) return null;
  if (operation.kind === "search") {
    if (!Array.isArray(value.items) || value.items.length > 20) return null;
    const items: Locality[] = [];
    for (const row of value.items) {
      const item = parseLocality(row);
      if (!item) return null;
      items.push(item);
    }
    const selected = nullable(value.selected);
    if (selected === undefined || (selected && selected.id !== operation.selected)) return null;
    return { kind: "search", items, selected };
  }
  const locality = nullable(value.locality);
  if (locality === undefined) return null;
  if (operation.kind === "nearest") {
    if (locality ? !(typeof value.distanceKm === "number" && value.distanceKm >= 0 && value.distanceKm <= 25) : value.distanceKm !== null) return null;
    return { kind: "nearest", locality, distanceKm: locality && typeof value.distanceKm === "number" ? value.distanceKm : null };
  }
  return { kind: "match", locality };
}

export const localityLabel = (locality: Locality, locale: "ar" | "en") => locale === "ar" ? locality.nameAr : locality.nameEn;
export const governorateLabel = (locality: Locality, locale: "ar" | "en") => locale === "ar" ? locality.governorateAr : locality.governorateEn;
