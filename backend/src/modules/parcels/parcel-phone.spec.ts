import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ParcelEditDto, ParcelInputDto } from './parcel.dto.js';
import { parcelValidation } from './parcel-http.js';
import {
  MerchantParcelDto,
  MerchantParcelEditDto,
} from '../merchant-portal/merchant-portal.dto.js';

const body = {
  merchantId: '71111111-1111-4111-8111-111111111111',
  zoneId: '72222222-2222-4222-8222-222222222222',
  finalCustomerAmount: '150.00',
  pricingVersion: 'a'.repeat(64),
  collectionMode: 'COD',
  recipientName: 'Recipient',
  recipientPhone: '+970591234567',
  destination: 'Address',
  description: 'Goods',
  pieces: 1,
};
const pipe = parcelValidation;

describe.each([
  ParcelInputDto,
  ParcelEditDto,
  MerchantParcelDto,
  MerchantParcelEditDto,
])('%s recipient mobile contract', (metatype) => {
  const { merchantId, ...merchantBody } = body;
  const valid = {
    ...(metatype === MerchantParcelDto || metatype === MerchantParcelEditDto
      ? {
          ...merchantBody,
          city: 'City',
          idempotencyKey: '73333333-3333-4333-8333-333333333333',
        }
      : { ...body, merchantId }),
    ...(metatype === ParcelEditDto || metatype === MerchantParcelEditDto
      ? { revision: 1 }
      : {}),
  };
  it.each([
    ['0591234567', '+970591234567'],
    ['0561234567', '+970561234567'],
    ['0521234567', '+972521234567'],
    ['+970591234567', '+970591234567'],
    ['+972521234567', '+972521234567'],
    ['00972521234567', '+972521234567'],
    [' 059-123 4567 ', '+970591234567'],
  ])('normalizes both phones %s to %s', async (input, expected) => {
    const result = await pipe.transform(
      { ...valid, recipientPhone: input, secondaryPhone: input },
      { type: 'body', metatype },
    );
    expect(result).toMatchObject({
      recipientPhone: expected,
      secondaryPhone: expected,
    });
  });
  for (const field of ['recipientPhone', 'secondaryPhone']) {
    it.each([
      '+000000001',
      '0000000',
      '+123456789',
      '+970501234567',
      '059123',
      '',
      ' ',
      591234567,
      '0591234567 ext 2',
    ])(
      `rejects invalid ${field} %s with an attributable field message`,
      async (phone) => {
        await expect(
          pipe.transform(
            { ...valid, [field]: phone },
            { type: 'body', metatype },
          ),
        ).rejects.toMatchObject({
          response: {
            statusCode: 400,
            message: expect.arrayContaining([
              expect.stringMatching(new RegExp(`^${field} `)),
            ]),
          },
        });
      },
    );
  }
  it('allows an omitted optional secondary phone', async () => {
    await expect(
      pipe.transform(valid, { type: 'body', metatype }),
    ).resolves.toMatchObject({ recipientPhone: body.recipientPhone });
  });
  it('keeps pricingVersion rejection attributable alongside invalid phone fields', async () => {
    try {
      await pipe.transform(
        {
          ...valid,
          recipientPhone: '+000000001',
          secondaryPhone: '+000000002',
          pricingVersion: '',
        },
        { type: 'body', metatype },
      );
      expect.fail(
        'Expected validation to reject invalid phones and an empty quote version',
      );
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error).toMatchObject({
        response: {
          message: expect.arrayContaining([
            expect.stringMatching(/^recipientPhone /),
            expect.stringMatching(/^secondaryPhone /),
            expect.stringMatching(/^pricingVersion /),
          ]),
        },
      });
    }
  });
});
