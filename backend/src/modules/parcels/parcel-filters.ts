import { trackingSearchPattern } from '../../common/tracking-number.js';
import { businessDateRange } from '../../common/business-time.js';
import { BadRequestException } from '@nestjs/common';
import { and, or, type ModelAccessor } from '@prisma/orm-postgres/orm-client';
import type { Contract } from '../../prisma/generated/contract.d';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TRANSITIONS } from './parcel-domain.js';
import { pattern, type ParcelRow } from './parcel-store.js';
import type { PageDto, ParcelFilterExtrasDto } from './parcel.dto.js';
export function validStatus(
  value: string,
): asserts value is ParcelRow['status'] {
  if (!Object.hasOwn(TRANSITIONS, value))
    throw new BadRequestException('Invalid parcel status');
}
export type ShipmentFilterInput = Pick<
  PageDto,
  | 'merchantId'
  | 'workerId'
  | 'city'
  | 'status'
  | 'currency'
  | 'search'
  | 'from'
  | 'to'
  | 'collectable'
> &
  ParcelFilterExtrasDto;
/** Validates and normalizes the filters once for both query forms. */
function parse(q: ShipmentFilterInput) {
  if (q.status !== undefined) validStatus(q.status);
  const statuses = q.statuses?.map((value) => {
    validStatus(value);
    return value;
  });
  if (q.unassigned && q.workerId)
    throw new BadRequestException(
      'Choose either a driver or parcels without a driver',
    );
  return {
    status: q.status as ParcelRow['status'] | undefined,
    statuses,
    // OD-29: date-only bounds are Asia/Hebron business days.
    dates: businessDateRange(q),
  };
}
/**
 * OD-26: the one parcel filter behind the list, status counts and Today's
 * work, always scoped to the trusted company.
 */
export function shipmentFilter(companyId: string, q: ShipmentFilterInput) {
  const { status, statuses, dates } = parse(q);
  return (s: ModelAccessor<Contract, 'Shipment', 'public'>) =>
    and(
      s.companyId.eq(companyId),
      ...(q.merchantId ? [s.merchantId.eq(q.merchantId)] : []),
      ...(q.workerId ? [s.workerId.eq(q.workerId)] : []),
      ...(q.unassigned ? [s.workerId.isNull()] : []),
      ...(q.city ? [s.city.eq(q.city)] : []),
      ...(status ? [s.status.eq(status)] : []),
      ...(statuses ? [s.status.in(statuses)] : []),
      ...(q.currency ? [s.currency.eq(q.currency)] : []),
      ...(dates.from ? [s.createdAt.gte(dates.from)] : []),
      ...(dates.to ? [s.createdAt.lte(dates.to)] : []),
      // Mirrors collect(): delivered, not yet collected, and something to collect.
      ...(q.collectable === true
        ? [
            s.status.eq('DELIVERED'),
            s.collection.none(),
            or(
              s.codMinor.gt(0n),
              and(s.pricingMode.eq('LEGACY'), s.feePayer.eq('CUSTOMER')),
            ),
          ]
        : []),
      ...(q.search
        ? [
            or(
              s.trackingNumber.ilike(trackingSearchPattern(q.search, true)),
              s.recipientName.ilike(pattern(q.search)),
              s.recipientPhone.ilike(pattern(q.search)),
              s.merchantReference.ilike(pattern(q.search)),
              s.merchant.some((m) =>
                and(
                  m.companyId.eq(companyId),
                  m.name.ilike(pattern(q.search!)),
                ),
              ),
            ),
          ]
        : []),
    );
}
type RawSql = PrismaService['db']['raw'];
/**
 * A fragment raw.sql can interpolate, named through PrismaService so the
 * production (declaration) build can emit this export.
 */
export type ScopedShipmentsSql = Parameters<RawSql['sql']>[1];
/**
 * SQL form of shipmentFilter for aggregates. Integration tests assert that
 * list totals and these counts agree for every supported filter.
 */
export function scopedShipmentsSql(
  raw: RawSql,
  companyId: string,
  q: ShipmentFilterInput,
): ScopedShipmentsSql {
  const { dates, statuses } = parse(q);
  const search = q.search ? pattern(q.search) : '';
  const tracking = q.search ? trackingSearchPattern(q.search, true) : '';
  return raw.sql`SELECT s.* FROM shipments s WHERE s."companyId"=${companyId}
      AND (${q.merchantId ?? ''}='' OR s."merchantId"=${q.merchantId ?? ''})
      AND (${q.workerId ?? ''}='' OR s."workerId"=${q.workerId ?? ''})
      AND (${q.unassigned === true}=false OR s."workerId" IS NULL)
      AND (${q.city ?? ''}='' OR s.city=${q.city ?? ''})
      AND (${q.status ?? ''}='' OR s.status=${q.status ?? ''})
      AND (${statuses?.join(',') ?? ''}='' OR s.status::text=ANY(string_to_array(${statuses?.join(',') ?? ''},',')))
      AND (${q.currency ?? ''}='' OR s.currency=${q.currency ?? ''})
      AND s."createdAt">=${dates.from?.toString() ?? '0001-01-01T00:00:00Z'}::timestamptz
      AND s."createdAt"<=${dates.to?.toString() ?? '9999-12-31T23:59:59Z'}::timestamptz
      AND (${q.collectable === true}=false OR (s.status='DELIVERED'
        AND NOT EXISTS(SELECT 1 FROM cod_collections c WHERE c."shipmentId"=s.id AND c."companyId"=s."companyId")
        AND (s."codMinor">0 OR (s."pricingMode"='LEGACY' AND s."feePayer"='CUSTOMER'))))
      AND (${search}='' OR s."trackingNumber" ILIKE ${tracking} OR s."recipientName" ILIKE ${search} OR s."recipientPhone" ILIKE ${search} OR s."merchantReference" ILIKE ${search} OR EXISTS(SELECT 1 FROM merchants m WHERE m.id=s."merchantId" AND m."companyId"=s."companyId" AND m."companyId"=${companyId} AND m.name ILIKE ${search}))
    `.returnsRow({ id: 'pg/text@1' });
}
