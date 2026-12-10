import { trackingSearchPattern } from '../../common/tracking-number.js';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, or } from '@prisma/orm-postgres/orm-client';
import { generateTrackingNumber } from '../../common/tracking-number.js';
import { MerchantPortalStore } from './merchant-portal.store.js';
import {
  historyView,
  now,
  pattern,
  type ParcelTransaction,
  type ParcelRow,
} from '../parcels/parcel-store.js';
import { editNote } from '../parcels/parcel-history.js';
import type { MerchantContext } from '../merchant-access/merchant-access.types.js';
import type {
  MerchantParcelDto,
  MerchantPageDto,
} from './merchant-portal.dto.js';
import type { MerchantPricingService } from '../merchant-pricing/merchant-pricing.service.js';
import { TRANSITIONS } from '../parcels/parcel-domain.js';
function validStatus(value: string): asserts value is ParcelRow['status'] {
  if (!Object.hasOwn(TRANSITIONS, value))
    throw new BadRequestException('Invalid parcel status');
}
type Snapshot = Awaited<
  ReturnType<MerchantPricingService['quote']>
>['snapshot'];
// Merchant-facing parcel fields. Company pricing internals (plan, plan version,
// fee components/discounts), internal staff notes and staff/driver IDs stay server-side.
const MERCHANT_PARCEL_FIELDS = [
  'id',
  'companyId',
  'merchantId',
  'requestedBy',
  'warehouseId',
  'trackingNumber',
  'merchantReference',
  'recipientName',
  'recipientPhone',
  'secondaryPhone',
  'city',
  'destination',
  'latitude',
  'longitude',
  'description',
  'pieces',
  'customerNotes',
  'deliveryZoneId',
  'currency',
  'codAmount',
  'deliveryFee',
  'serviceFee',
  'returnFee',
  'returnFeePolicy',
  'feePayer',
  'expectedCustomerTotal',
  'collectionRequired',
  'finalCustomerAmount',
  'pricingMode',
  'collectionMode',
  'pickupMethod',
  'status',
  'custody',
  'locationLabel',
  'locationSource',
  'locationUpdatedAt',
  'attemptCount',
  'deliveredAt',
  'returnedAt',
  'revision',
  'createdAt',
  'updatedAt',
] as const;
export function merchantParcelWire(row: ParcelRow) {
  const view: Record<string, unknown> = historyView(row);
  return Object.fromEntries(
    MERCHANT_PARCEL_FIELDS.map((field) => [field, view[field] ?? null]),
  );
}
/** Merchant view of a parcel request; the company-side snapshot stays private. */
export function merchantRequestWire(row: {
  id: string;
  shipmentId: string;
  kind: string;
  status: string;
  reason: string;
  reviewReason: string | null;
  reviewedAt: unknown;
  createdAt: unknown;
}) {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    kind: row.kind,
    status: row.status,
    reason: row.reason,
    reviewReason: row.reviewReason,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
  };
}
@Injectable()
export class MerchantParcelsRepository {
  constructor(
    @Inject(MerchantPortalStore) private readonly store: MerchantPortalStore,
  ) {}
  async find(context: MerchantContext, id: string, tx?: ParcelTransaction) {
    const row = await (tx?.orm.public ?? this.store.orm).Shipment.where({
      id,
      companyId: context.companyId,
      merchantId: context.merchantId,
    }).first();
    if (!row) throw new NotFoundException('Parcel not found');
    return row;
  }
  async list(context: MerchantContext, q: MerchantPageDto) {
    let query = this.store.orm.Shipment.where({
      companyId: context.companyId,
      merchantId: context.merchantId,
    });
    if (q.search)
      query = query.where((s) =>
        or(
          s.trackingNumber.ilike(trackingSearchPattern(q.search!, false)),
          s.recipientName.ilike(pattern(q.search!)),
          s.merchantReference.ilike(pattern(q.search!)),
        ),
      );
    // Validated strings must still be checked against the generated status set in the service.
    if (q.status) {
      const status = q.status;
      validStatus(status);
      query = query.where({ status });
    }
    const items = await query
      .orderBy([(s) => s.createdAt.desc(), (s) => s.id.desc()])
      .offset((q.page - 1) * q.pageSize)
      .limit(q.pageSize + 1)
      .all();
    return {
      items: items.slice(0, q.pageSize).map(merchantParcelWire),
      page: q.page,
      pageSize: q.pageSize,
      hasNext: items.length > q.pageSize,
    };
  }
  async detail(context: MerchantContext, id: string) {
    const row = await this.find(context, id);
    const history =
      context.owner || context.permissions.includes('HISTORY_VIEW');
    const events = history
      ? await this.store.orm.ShipmentHistory.where({ shipmentId: id })
          .where((h) =>
            h.shipment.some((s) =>
              and(
                s.companyId.eq(context.companyId),
                s.merchantId.eq(context.merchantId),
              ),
            ),
          )
          .select(
            'id',
            'event',
            'fromStatus',
            'toStatus',
            'custody',
            'locationLabel',
            'occurredAt',
          )
          .orderBy([(e) => e.occurredAt.desc(), (e) => e.sequence.desc(), (e) => e.id.desc()])
          .limit(100)
          .all()
      : [];
    const beforeReceipt =
      row.status === 'CREATED' && row.custody === 'MERCHANT';
    const activeReceived =
      [
        'RECEIVED_FROM_MERCHANT',
        'AT_WAREHOUSE',
        'ASSIGNED',
        'OUT_FOR_DELIVERY',
        'FAILED_DELIVERY',
      ].includes(row.status) && row.custody !== 'MERCHANT';
    const edit = context.owner || context.permissions.includes('PARCEL_EDIT'),
      cancel = context.owner || context.permissions.includes('PARCEL_CANCEL');
    return {
      parcel: merchantParcelWire(row),
      events,
      historyAvailable: history,
      actions: {
        edit: edit && beforeReceipt,
        cancel: cancel && beforeReceipt,
        requestAmendment: edit && activeReceived,
        requestCancellation: cancel && activeReceived,
      },
    };
  }
  async save(
    tx: ParcelTransaction,
    context: Pick<MerchantContext, 'companyId' | 'merchantId' | 'userId'>,
    input: MerchantParcelDto,
    snapshot: Snapshot,
    old?: ParcelRow,
  ) {
    const merchant = await tx.orm.public.Merchant.where({
      id: context.merchantId,
      companyId: context.companyId,
    }).first();
    if (!merchant) throw new NotFoundException('Merchant not found');
    const data = {
      ...snapshot,
      recipientName: input.recipientName,
      recipientPhone: input.recipientPhone,
      secondaryPhone: input.secondaryPhone ?? null,
      city: input.city,
      destination: input.destination,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      description: input.description,
      pieces: input.pieces,
      merchantReference: input.merchantReference ?? null,
      customerNotes: input.notes ?? null,
      collectionMode: input.collectionMode,
      // OD-106: new parcels take the return terms of the merchant pricing version.
      returnFeeMinor: old?.returnFeeMinor ?? snapshot.returnFeeMinor,
      returnFeePolicy: old?.returnFeePolicy ?? snapshot.returnFeePolicy,
      responsibleActorId: context.userId,
    };
    const parcel = old
      ? await tx.orm.public.Shipment.where({
          id: old.id,
          companyId: context.companyId,
          merchantId: context.merchantId,
          revision: old.revision,
        }).update({ ...data, revision: old.revision + 1 })
      : await tx.orm.public.Shipment.create({
          ...data,
          companyId: context.companyId,
          merchantId: context.merchantId,
          requestedBy: context.userId,
          trackingNumber: generateTrackingNumber(),
          status: 'CREATED',
          custody: 'MERCHANT',
          locationLabel: merchant.pickupAddress,
          locationSource: 'MERCHANT_ADDRESS',
          locationUpdatedAt: now(),
        });
    if (!parcel)
      throw new ConflictException('Parcel changed; reload before retrying');
    await tx.orm.public.ShipmentHistory.create({
      shipmentId: parcel.id,
      actorId: context.userId,
      event: old ? 'MERCHANT_PARCEL_EDITED' : 'MERCHANT_PARCEL_CREATED',
      fromStatus: old?.status ?? null,
      toStatus: parcel.status,
      custody: parcel.custody,
      locationLabel: parcel.locationLabel,
      note: old ? editNote(historyView(old), historyView(parcel)) : null,
    });
    return parcel;
  }
}
