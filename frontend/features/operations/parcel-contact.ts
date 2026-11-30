/** Contact links for a stored E.164 recipient phone (BR-035 forms, OD-28). */
const E164 = /^\+[1-9]\d{7,14}$/;

export function telHref(phone: string | null | undefined): string | null {
  return phone && E164.test(phone) ? `tel:${phone}` : null;
}
/** wa.me takes the international number without "+" or separators. */
export function whatsappHref(phone: string | null | undefined): string | null {
  return phone && E164.test(phone) ? `https://wa.me/${phone.slice(1)}` : null;
}
/** Opens the stored pin in Google Maps; never geocodes text. */
export function mapsHref(latitude: number | null | undefined, longitude: number | null | undefined): string | null {
  if (typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
}
