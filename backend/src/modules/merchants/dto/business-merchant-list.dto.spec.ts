import { describe, expect, it } from 'vitest';
import { parcelValidation } from '../../parcels/parcel-http.js';
import {
  BusinessMerchantCountsDto,
  BusinessMerchantListDto,
  MERCHANT_LIST_GROUPS,
} from './business-merchant-list.dto.js';

describe('UI-00 / OD-43 business merchant list query', () => {
  it('accepts exactly the four approved tab groups', async () => {
    expect(MERCHANT_LIST_GROUPS).toEqual(['ACTIVE', 'PENDING_ACTIVATION', 'NO_INVITATION', 'PAUSED']);
    for (const group of MERCHANT_LIST_GROUPS)
      expect(
        await parcelValidation.transform({ group }, { type: 'query', metatype: BusinessMerchantListDto }),
      ).toMatchObject({ group, page: 1, pageSize: 25 });
    for (const group of ['SUSPENDED', 'active', 'ALL'])
      await expect(
        parcelValidation.transform({ group }, { type: 'query', metatype: BusinessMerchantListDto }),
      ).rejects.toMatchObject({ status: 400 });
  });
  it('bounds the search used by both the list and its counts', async () => {
    expect(
      await parcelValidation.transform({ search: '  أمانة ' }, { type: 'query', metatype: BusinessMerchantCountsDto }),
    ).toMatchObject({ search: 'أمانة' });
    for (const metatype of [BusinessMerchantListDto, BusinessMerchantCountsDto])
      await expect(
        parcelValidation.transform({ search: 'x'.repeat(101) }, { type: 'query', metatype }),
      ).rejects.toMatchObject({ status: 400 });
    await expect(
      parcelValidation.transform({ group: 'PAUSED' }, { type: 'query', metatype: BusinessMerchantCountsDto }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
