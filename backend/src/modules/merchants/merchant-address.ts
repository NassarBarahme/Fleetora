/** OD-45 pickup address parts as accepted from staff merchant input. */
export type MerchantAddressInput = {
  city?: string;
  pickupAddress?: string;
  pickupLocality?: string | null;
  pickupArea?: string | null;
  pickupLandmark?: string | null;
};

/**
 * OD-45 (same pattern as OD-36): with a locality, the required `city` and
 * `pickupAddress` are composed from the parts so parcels, pickups and older
 * clients keep one readable address. Without a locality the free text stays
 * as sent and the parts are cleared.
 */
export function merchantPickupAddress(input: MerchantAddressInput) {
  const pickupLocality = input.pickupLocality ?? null;
  if (!pickupLocality)
    return {
      city: input.city ?? '',
      pickupAddress: input.pickupAddress ?? '',
      pickupLocality: null,
      pickupArea: null,
      pickupLandmark: null,
    };
  const pickupArea = input.pickupArea ?? null,
    pickupLandmark = input.pickupLandmark ?? null;
  return {
    city: pickupLocality,
    pickupAddress: [pickupArea, pickupLandmark, pickupLocality]
      .filter(Boolean)
      .join(', '),
    pickupLocality,
    pickupArea,
    pickupLandmark,
  };
}
