import { validationErrors, type ParcelFieldErrors } from "./parcel-validation";

/** OD-28 / OD-45: merchant form fields whose server 400s get a static correction hint. */
const merchantFieldCodes: ParcelFieldErrors = {
  name: "text150", contactName: "text150", phone: "phone", secondaryPhone: "phone",
  pickupAddress: "text500", city: "text100", pickupLocality: "max120", pickupArea: "max200",
  pickupLandmark: "max200", latitude: "latitude", longitude: "longitude", notes: "text2000",
  deliveryFee: "amount", returnFee: "amount", serviceFee: "amount", feePayer: "choice",
  returnFeePolicy: "choice", currency: "choice",
};
export function merchantValidationErrors(body: unknown): ParcelFieldErrors {
  return validationErrors(body, merchantFieldCodes);
}
