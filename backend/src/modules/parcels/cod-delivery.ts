import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { assertMerchantActive } from './cod-collection.js';
import { companyCurrency } from './company-currency.js';
import { amount as decimal, money } from './parcel-domain.js';
import type { ParcelRow, ParcelTransaction } from './parcel-store.js';

/**
 * Shared by the driver (OD-144, OD-145, OD-147) and staff (OD-144, OD-155..OD-159)
 * deliveries with collection: the same errors, idempotency and checks, so both
 * paths answer a COD parcel the same way before recordCodCollection() writes.
 */

/** A delivery with collection that is replayed by its idempotency key. */
export type Idempotency = { key: string; payloadHash: string };

export const codRequired = () =>
  new ConflictException({
    message:
      'This parcel has an amount to collect; it cannot be delivered without the collection',
    code: 'COD_REQUIRED',
  });

/** The request a key stands for: action, actor, parcel and the body without the key. */
export function deliveryPayloadHash(
  action: string,
  actorId: string,
  parcelId: string,
  input: Record<string, unknown>,
) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        action,
        actorId,
        parcelId,
        input: Object.entries(input).sort(([a], [b]) => a.localeCompare(b)),
      }),
    )
    .digest('hex');
}

/**
 * True when [idempotency] was already used for this exact request (a replay);
 * 409 IDEMPOTENCY_KEY_REUSED when the key belongs to a different request.
 */
export async function replays(
  tx: ParcelTransaction,
  companyId: string,
  idempotency: Idempotency,
) {
  const previous = await tx.orm.public.MonetaryRequest.where({
    companyId,
    key: idempotency.key,
  }).first();
  if (!previous) return false;
  if (previous.payloadHash !== idempotency.payloadHash)
    throw new ConflictException({
      message: 'Idempotency key belongs to a different request',
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  return true;
}

/**
 * Before any write: OD-13 merchant ACTIVE, OD-02 currency (the company's and
 * the parcel's, else 400), the exact amount (409 AMOUNT_MISMATCH with the
 * amount to collect), and no collection yet (409 COLLECTION_EXISTS).
 */
export async function assertCollectible(
  tx: ParcelTransaction,
  parcel: ParcelRow,
  total: bigint,
  input: { amount: string; currency: string },
) {
  const companyId = parcel.companyId;
  if (!parcel.merchantId)
    throw new BadRequestException('This parcel has no merchant to collect for');
  await assertMerchantActive(tx, companyId, parcel.merchantId);
  await companyCurrency(tx, companyId, input.currency);
  if (input.currency !== parcel.currency)
    throw new BadRequestException(
      `Currency must be the parcel currency (${parcel.currency})`,
    );
  if (money(input.amount, parcel.currency) !== total)
    throw new ConflictException({
      message: 'The amount must equal the amount to collect',
      code: 'AMOUNT_MISMATCH',
      details: {
        amountToCollect: decimal(total, parcel.currency),
        currency: parcel.currency,
      },
    });
  if (
    await tx.orm.public.CodCollection.where({
      companyId,
      shipmentId: parcel.id,
    }).first()
  )
    throw new ConflictException({
      message: 'A collection is already recorded for this parcel',
      code: 'COLLECTION_EXISTS',
    });
}
