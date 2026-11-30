import { describe, expect, it } from 'vitest';
import { parcelAddress } from './parcel-address.js';

describe('OD-36 structured parcel destination', () => {
  it('composes destination from area, landmark and locality when a locality is given', () => {
    expect(
      parcelAddress({
        destination: 'ignored client text',
        destinationLocality: 'رام الله',
        destinationArea: 'الماصيون، شارع الإرسال',
        destinationLandmark: 'مقابل البلدية',
      }),
    ).toEqual({
      destination: 'الماصيون، شارع الإرسال, مقابل البلدية, رام الله',
      destinationLocality: 'رام الله',
      destinationArea: 'الماصيون، شارع الإرسال',
      destinationLandmark: 'مقابل البلدية',
    });
    expect(parcelAddress({ destinationLocality: 'Nablus' })).toEqual({
      destination: 'Nablus',
      destinationLocality: 'Nablus',
      destinationArea: null,
      destinationLandmark: null,
    });
  });
  it('keeps the free-text destination for clients that send no locality', () => {
    expect(
      parcelAddress({ destination: 'Legacy address', destinationArea: 'Area' }),
    ).toEqual({
      destination: 'Legacy address',
      destinationLocality: null,
      destinationArea: 'Area',
      destinationLandmark: null,
    });
  });
});
