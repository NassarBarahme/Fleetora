import type { HeadquartersAddress } from "@/features/fleet/fleet.types";

/**
 * "Town, area/street, landmark"; falls back to the legacy free-text address. `town` is the
 * stored locality already shown in the active language (see useLocalityName).
 */
export function headquartersAddressLine(headquarters: HeadquartersAddress, locale: "ar" | "en", town: string | null = headquarters.locality): string {
  const parts = [town, headquarters.street, headquarters.landmark].filter((part): part is string => Boolean(part?.trim()));
  return parts.length ? parts.join(locale === "ar" ? "، " : ", ") : (headquarters.address ?? "");
}
