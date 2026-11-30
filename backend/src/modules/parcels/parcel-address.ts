/** OD-36 address parts as accepted from staff parcel input. */
export type ParcelAddressInput = {
  destination?: string;
  destinationLocality?: string | null;
  destinationArea?: string | null;
  destinationLandmark?: string | null;
};

/**
 * OD-36: with a locality, the required `destination` text is composed from
 * the parts (area, landmark, locality) so lists, drivers and older clients
 * keep one readable address. Without a locality the free text stays as sent.
 */
export function parcelAddress(input: ParcelAddressInput) {
  const destinationLocality = input.destinationLocality ?? null,
    destinationArea = input.destinationArea ?? null,
    destinationLandmark = input.destinationLandmark ?? null;
  const destination = destinationLocality
    ? [destinationArea, destinationLandmark, destinationLocality]
        .filter(Boolean)
        .join(', ')
    : (input.destination ?? '');
  return { destination, destinationLocality, destinationArea, destinationLandmark };
}
