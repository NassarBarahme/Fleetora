import { localityName } from "@/lib/localities/search";
import type { HeadquartersAddress } from "@/features/fleet/fleet.types";

/** "Town, area/street, landmark" in the active language; falls back to the legacy free-text address. */
export function headquartersAddressLine(headquarters: HeadquartersAddress, locale: "ar" | "en"): string {
  const parts = [localityName(headquarters.locality, locale), headquarters.street, headquarters.landmark].filter((part): part is string => Boolean(part?.trim()));
  return parts.length ? parts.join(locale === "ar" ? "، " : ", ") : (headquarters.address ?? "");
}
