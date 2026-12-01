import { describe, expect, it } from 'vitest';
import { merchantPickupAddress } from './merchant-address.js';

describe('OD-45 structured merchant pickup address', () => {
  it('composes the compatible city and pickupAddress from the parts when a locality is given', () => {
    expect(
      merchantPickupAddress({
        city: 'ignored',
        pickupAddress: 'ignored client text',
        pickupLocality: 'نابلس',
        pickupArea: 'شارع رفيديا',
        pickupLandmark: 'مقابل مخبز الأمل',
      }),
    ).toEqual({
      city: 'نابلس',
      pickupAddress: 'شارع رفيديا, مقابل مخبز الأمل, نابلس',
      pickupLocality: 'نابلس',
      pickupArea: 'شارع رفيديا',
      pickupLandmark: 'مقابل مخبز الأمل',
    });
    expect(merchantPickupAddress({ pickupLocality: 'جنين' })).toMatchObject({
      city: 'جنين',
      pickupAddress: 'جنين',
      pickupArea: null,
      pickupLandmark: null,
    });
  });
  it('keeps the free city and address for older clients and clears the parts', () => {
    expect(
      merchantPickupAddress({ city: 'Ramallah', pickupAddress: 'Main street' }),
    ).toEqual({
      city: 'Ramallah',
      pickupAddress: 'Main street',
      pickupLocality: null,
      pickupArea: null,
      pickupLandmark: null,
    });
  });
});
