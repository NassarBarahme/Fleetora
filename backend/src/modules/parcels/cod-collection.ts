import { ConflictException, NotFoundException } from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import type { CollectionDto } from './parcel.dto.js';
import {
  assertActiveMerchant,
  assertFullAmount,
  collectionTotal,
  money,
} from './parcel-domain.js';
import type { ParcelRow, ParcelStore, ParcelTransaction } from './parcel-store.js';

/** What a collection records besides the parcel and the actor. */
export type CollectionInput = Pick<
  CollectionDto,
  'amount' | 'method' | 'reference' | 'notes'
>;

/** OD-13: money only moves for an ACTIVE merchant of the company. */
export async function assertMerchantActive(
  tx: ParcelTransaction,
  companyId: string,
  merchantId: string,
) {
  const merchant = await tx.orm.public.Merchant.where({
    companyId,
    id: merchantId,
  })
    .select('activationStatus')
    .first();
  if (!merchant) throw new NotFoundException('Merchant not found');
  assertActiveMerchant(merchant);
}

/**
 * The one COD collection write (OD-144, OD-149): the staff collect path today,
 * the driver and staff delivery paths later. Runs inside the caller's
 * transaction, which already holds the company lock and the idempotency
 * record (ParcelStore.monetary), and has loaded [parcel] by id and company.
 *
 * In order: the parcel's merchant must exist and be ACTIVE; then
 * [assertParcel] (the caller's state rule, e.g. "already DELIVERED"); the
 * amount must be exactly collectionTotal(); no collection may exist yet.
 * Writes the collection (driver = parcel.workerId), the GOODS ledger entry
 * when there are goods, and the COD_COLLECTED history row. Returns the
 * collection id. Any failure rolls the whole transaction back.
 */
export async function recordCodCollection(
  store: ParcelStore,
  tx: ParcelTransaction,
  companyId: string,
  parcel: ParcelRow,
  actor: TokenPayload,
  input: CollectionInput,
  assertParcel: (parcel: ParcelRow) => void = () => {},
): Promise<string> {
  const merchantId = parcel.merchantId;
  if (!merchantId) throw new NotFoundException('Parcel not found');
  await assertMerchantActive(tx, companyId, merchantId);
  assertParcel(parcel);
  assertFullAmount(
    money(input.amount, parcel.currency),
    collectionTotal(
      parcel.codMinor,
      parcel.deliveryFeeMinor,
      parcel.serviceFeeMinor,
      parcel.feePayer,
      parcel.pricingMode,
    ),
  );
  if (
    await tx.orm.public.CodCollection.where({
      companyId,
      shipmentId: parcel.id,
    }).first()
  )
    throw new ConflictException('Collection already recorded');
  const collection = await tx.orm.public.CodCollection.create({
    companyId,
    shipmentId: parcel.id,
    merchantId,
    workerId: parcel.workerId,
    currency: parcel.currency,
    amountMinor: money(input.amount, parcel.currency),
    goodsMinor: parcel.codMinor,
    method: input.method,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    recordedBy: actor.sub,
  });
  if (parcel.codMinor > 0n)
    await tx.orm.public.MerchantLedgerEntry.create({
      companyId,
      merchantId,
      shipmentId: parcel.id,
      collectionId: collection.id,
      currency: parcel.currency,
      kind: 'GOODS',
      amountMinor: parcel.codMinor,
      reason: 'Goods COD collected; awaiting company remittance',
      actorId: actor.sub,
      postingKey: `GOODS:${parcel.id}`,
    });
  await store.event(tx, parcel, actor, 'COD_COLLECTED', input.reference);
  return collection.id;
}
