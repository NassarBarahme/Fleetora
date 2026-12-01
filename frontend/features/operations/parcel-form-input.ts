import { normalizeParcelPhone, type ParcelFieldErrors } from "./parcel-validation";

const TEXT = [
  "merchantId", "merchantReference", "recipientName", "zoneId", "finalCustomerAmount", "pricingVersion",
  "collectionMode", "destinationLocality", "destinationArea", "destinationLandmark", "instructions",
  "customerNotes", "description", "declaredValue", "notes", "priority", "scheduledAt",
] as const;
const NUMBERS = ["latitude", "longitude", "pieces", "weight"] as const;
const PHONES = ["recipientPhone", "secondaryPhone"] as const;

/**
 * Staff parcel create/edit payload from the full-page form (OD-36). Address
 * parts replace the free-text destination, which the server composes. The
 * schedule picker already submits an exact Asia/Hebron instant (OD-34).
 */
export function parcelFormInput(read: (name: string) => string | null): { input: Record<string, unknown>; errors: ParcelFieldErrors } {
  const value = (name: string) => (read(name) ?? "").trim();
  const input: Record<string, unknown> = {};
  const errors: ParcelFieldErrors = {};
  for (const name of TEXT) input[name] = value(name) || null;
  for (const name of NUMBERS) input[name] = value(name) ? Number(value(name)) : null;
  for (const name of PHONES) {
    const raw = value(name);
    if (!raw) { input[name] = null; continue; }
    const phone = normalizeParcelPhone(raw);
    input[name] = phone ?? raw;
    if (!phone) errors[name] = "phone";
  }
  return { input, errors };
}
