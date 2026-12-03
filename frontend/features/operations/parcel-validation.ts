/** Mirrors the backend's BR-035 mobile formats for immediate form feedback. */
export function normalizeParcelPhone(input: string): string | null {
  if (input.length > 40 || !/^[+\d ()-]+$/.test(input)) return null;
  let phone = input.replace(/[ ()-]/g, "");
  if (phone.startsWith("00")) phone = "+" + phone.slice(2);
  if (/^05[69]\d{7}$/.test(phone)) phone = "+970" + phone.slice(1);
  else if (/^05\d{8}$/.test(phone)) phone = "+972" + phone.slice(1);
  return /^\+9705[69]\d{7}$/.test(phone) || /^\+9725\d{8}$/.test(phone) ? phone : null;
}

export const parcelFieldErrorMessages = {
  phone: "Enter a valid Palestinian or Israeli mobile number.",
  quote: "Wait for a current price quote before saving.",
  selection: "Choose a record from the list.",
  amount: "Enter a non-negative amount with up to 14 whole digits and 3 decimal places.",
  pieces: "Enter a whole number of pieces from 1 to 1000.",
  latitude: "Enter a latitude from -90 to 90.",
  longitude: "Enter a longitude from -180 to 180.",
  weight: "Enter a weight from 0.001 to 100000.",
  date: "Choose a valid date and time.",
  choice: "Choose one of the available options.",
  text150: "Enter text from 1 to 150 characters.",
  text500: "Enter text from 1 to 500 characters.",
  text100: "Use no more than 100 characters.",
  text2000: "Use no more than 2000 characters.",
  text20: "Use no more than 20 characters.",
  locality: "Choose a city or town from the list.",
  // OD-105: rendered with a Pricing link for admins by the address fields.
  outsideDeliveryArea: "parcelPage.outsideZone",
  text200: "Enter text from 1 to 200 characters.",
  max200: "Use no more than 200 characters.",
  max120: "Use no more than 120 characters.",
} as const;
export type ParcelFieldErrors = Record<string, keyof typeof parcelFieldErrorMessages>;
const fieldCodes: ParcelFieldErrors = {
  merchantId: "selection", merchantReference: "text100", recipientName: "text150",
  recipientPhone: "phone", secondaryPhone: "phone", zoneId: "selection",
  finalCustomerAmount: "amount", pricingVersion: "quote", collectionMode: "choice",
  destination: "text500", latitude: "latitude", longitude: "longitude", instructions: "text2000",
  description: "text500", pieces: "pieces", weight: "weight", declaredValue: "text20",
  notes: "text2000", scheduledAt: "date", priority: "choice", customerNotes: "text2000",
  destinationLocality: "max120", destinationArea: "max200", destinationLandmark: "max200",
};
export function parcelValidationErrors(body: unknown): ParcelFieldErrors {
  // OD-105: the backend refuses a listed town outside every company zone with this code.
  if (typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" && body.message.startsWith("OUTSIDE_DELIVERY_AREA:"))
    return { destinationLocality: "outsideDeliveryArea" };
  return validationErrors(body, fieldCodes);
}
/** Maps recognized 400 field names to static AR/EN guidance; backend text is never shown. */
export function validationErrors(body: unknown, codes: ParcelFieldErrors): ParcelFieldErrors {
  if (typeof body !== "object" || body === null || !("message" in body) || !Array.isArray(body.message)) return {};
  const errors: ParcelFieldErrors = {};
  for (const message of body.message) {
    if (typeof message !== "string") continue;
    const name = /^([A-Za-z][A-Za-z0-9]*)\s/.exec(message)?.[1];
    if (!name || !Object.hasOwn(codes, name)) continue;
    errors[name] = codes[name];
  }
  return errors;
}
