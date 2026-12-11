import { IntersectionType, OmitType, PickType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TRANSITIONS } from './parcel-domain.js';
import { ParcelMobilePhone } from './parcel-phone.js';
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
export class PageDto {
  @IsOptional() @IsIn(['createdAt', 'trackingNumber', 'scheduledAt']) sort:
    'createdAt' | 'trackingNumber' | 'scheduledAt' = 'createdAt';
  @IsOptional() @IsIn(['asc', 'desc']) direction: 'asc' | 'desc' = 'desc';
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsUUID() merchantId?: string;
  @IsOptional() @IsUUID() workerId?: string;
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @IsOptional()
  @IsIn([
    'CUSTOMER_REFUSED',
    'UNREACHABLE',
    'WRONG_ADDRESS',
    'DAMAGED',
    'OTHER',
    'CUSTOMER_CANCELLED',
    'ATTEMPTS_EXHAUSTED',
    'MERCHANT_REQUESTED',
  ])
  reason?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100) city?: string;
  /** OD-13: list only PENDING or only ACTIVE merchants (e.g. operational pickers). */
  @IsOptional() @IsIn(['PENDING', 'ACTIVE']) activationStatus?: 'PENDING' | 'ACTIVE';
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  active?: boolean;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  remitted?: boolean;
  /** Parcels only: delivered, uncollected parcels with an amount to collect. */
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  collectable?: boolean;
}
export class RevisionDto {
  @IsInt() @Min(1) revision!: number;
}
export class MerchantInputDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  contactName!: string;
  /** OD-28: the parcel/driver mobile rules, normalized to E.164. */
  @ParcelMobilePhone()
  phone!: string;
  @IsOptional()
  @ParcelMobilePhone()
  secondaryPhone?: string;
  /** Required unless a locality is given; then the server composes it (OD-45). */
  @ValidateIf((o: { pickupLocality?: string | null }) => !o.pickupLocality)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  pickupAddress?: string;
  @ValidateIf((o: { pickupLocality?: string | null }) => !o.pickupLocality)
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) city?: string;
  // OD-45: pickup address parts (same pattern as OD-36). The locality is a label from
  // the OD-25 list; coordinates remain the authoritative location.
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(120)
  pickupLocality?: string | null;
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  pickupArea?: string | null;
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  pickupLandmark?: string | null;
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number;
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  /** OD-02: optional; when sent it must equal the company currency. */
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsString() @MaxLength(20) deliveryFee!: string;
  @IsString() @MaxLength(20) returnFee!: string;
  @IsOptional() @IsIn(['NONE', 'ON_MERCHANT_HANDOFF']) returnFeePolicy?: string;
  @IsString() @MaxLength(20) serviceFee!: string;
  @IsIn(['MERCHANT', 'CUSTOMER']) feePayer!: 'MERCHANT' | 'CUSTOMER';
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  paymentNotes?: string;
}
export class MerchantEditDto extends MerchantInputDto {
  @IsInt() @Min(1) revision!: number;
}
export class ParcelInputDto {
  @IsUUID() merchantId!: string;
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  merchantReference?: string;
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  recipientName!: string;
  @ParcelMobilePhone()
  recipientPhone!: string;
  @IsOptional()
  @ParcelMobilePhone()
  secondaryPhone?: string;
  /** City and price come from the zone; staff never type a free delivery fee. */
  @IsUUID() zoneId!: string;
  /** OD-105: a platform locality id; when given (or a listed locality label), it determines the zone. */
  @IsOptional() @IsString() @MaxLength(80) @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  destinationLocalityId?: string;
  @IsString()
  @Matches(/^\d{1,14}(?:\.\d{1,3})?$/)
  finalCustomerAmount!: string;
  @IsString() @Matches(/^[a-f0-9]{64}$/) pricingVersion!: string;
  @IsIn(['COD', 'PREPAID']) collectionMode!: 'COD' | 'PREPAID';
  /** Required unless a locality is given; then the server composes it (OD-36). */
  @ValidateIf((o: { destinationLocality?: string | null }) => !o.destinationLocality)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  destination?: string;
  // OD-36: Palestinian-style address parts. The locality is a label from the
  // OD-25 list; coordinates remain the authoritative location.
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(120)
  destinationLocality?: string | null;
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  destinationArea?: string | null;
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  destinationLandmark?: string | null;
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude?: number;
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude?: number;
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  instructions?: string;
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  customerNotes?: string;
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;
  @IsInt() @Min(1) @Max(1000) pieces!: number;
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.001)
  @Max(100000)
  weight?: number;
  @IsOptional() @IsString() @MaxLength(20) declaredValue?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional() @IsIn(['NORMAL', 'HIGH', 'URGENT']) priority?:
    'NORMAL' | 'HIGH' | 'URGENT';
}
export class ParcelEditDto extends ParcelInputDto {
  @IsInt() @Min(1) revision!: number;
}
export class ParcelQuoteDto {
  @IsUUID() merchantId!: string;
  /** OD-105: either the zone or a destination locality whose zone is derived. */
  @ValidateIf((o: { localityId?: string }) => !o.localityId) @IsUUID() zoneId?: string;
  @IsOptional() @IsString() @MaxLength(80) @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  localityId?: string;
  @IsString()
  @Matches(/^\d{1,14}(?:\.\d{1,3})?$/)
  finalCustomerAmount!: string;
}
/** Statuses that place a parcel in a company warehouse and must name it. */
export const RECEIVING_STATUSES = ['RECEIVED_FROM_MERCHANT', 'AT_WAREHOUSE'];
/**
 * OD-144 / OD-155: the collection a COMPANY_ADMIN sends with DELIVERED on a
 * parcel with an amount to collect when STAFF_COD_DELIVERY_ENFORCED is on.
 */
export class DeliveryCollectionDto extends RevisionDto {
  @IsOptional() @IsString() @MaxLength(20) amount?: string;
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional() @IsIn(['CASH', 'BANK_TRANSFER', 'CARD']) method?: string;
  @IsOptional() @IsString() @Matches(/^[a-zA-Z0-9_-]{16,100}$/)
  idempotencyKey?: string;
}
export class TransitionDto extends DeliveryCollectionDto {
  @IsIn(Object.keys(TRANSITIONS)) status!: string;
  @ValidateIf((o: { status?: string }) =>
    RECEIVING_STATUSES.includes(o.status ?? ''),
  )
  @IsUUID()
  warehouseId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
export class AssignmentDto extends RevisionDto {
  @IsUUID() workerId!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
export class AttemptDto extends DeliveryCollectionDto {
  @IsIn(['FAILED', 'DELIVERED']) outcome!: 'FAILED' | 'DELIVERED';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) reason?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
export class LocationDto extends RevisionDto {
  @IsIn(['MERCHANT', 'COMPANY', 'WAREHOUSE', 'DRIVER', 'CUSTOMER'])
  custody!: string;
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  locationLabel!: string;
  @IsIn(['MANUAL_HANDOFF', 'WAREHOUSE', 'HEADQUARTERS'])
  locationSource!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
/** OD-231: `POST /parcels/:id/custody-override`; the reason is mandatory and audited. */
export class CustodyOverrideDto extends RevisionDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) reason!: string;
}
export class ReturnInputDto extends RevisionDto {
  @IsUUID() parcelId!: string;
  @IsIn([
    'CUSTOMER_REFUSED',
    'UNREACHABLE',
    'WRONG_ADDRESS',
    'DAMAGED',
    'OTHER',
    'CUSTOMER_CANCELLED',
    'ATTEMPTS_EXHAUSTED',
    'MERCHANT_REQUESTED',
  ])
  reason!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
export class IdempotentDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{16,100}$/) idempotencyKey!: string;
}
export class MethodDto extends IdempotentDto {
  @IsString() @MaxLength(20) amount!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) notes?: string;
  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD']) method!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) reference?: string;
}
export class CollectionDto extends MethodDto {
  @IsUUID() parcelId!: string;
}
export class AdjustmentDto extends IdempotentDto {
  @IsUUID() merchantId!: string;
  /** OD-02: optional; when sent it must equal the company currency. */
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsString() @MaxLength(20) amount!: string;
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}
export class ReversalDto extends IdempotentDto {
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}
export class PreviewDto {
  @IsUUID() merchantId!: string;
  /** OD-02: optional; when sent it must equal the company currency. */
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}
export class SettlementCreateDto extends PreviewDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{16,100}$/) idempotencyKey!: string;
  @IsString() @Matches(/^[a-f0-9]{64}$/) expectedPreviewHash!: string;
}
export class SettlementActionDto extends IdempotentDto {
  @IsInt() @Min(1) revision!: number;
}
export class SettlementCancelDto extends SettlementActionDto {
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}
export class PaymentDto extends IdempotentDto {
  @IsString() @MaxLength(20) amount!: string;
  @IsIn(['CASH', 'BANK_TRANSFER', 'CARD']) method!: string;
  @IsInt() @Min(1) revision!: number;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) reference!: string;
  @IsDateString() paidAt!: string;
}

const booleanQuery = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const statusList = ({ value }: { value: unknown }) =>
  (Array.isArray(value) ? value : [value]).flatMap((item) =>
    typeof item === 'string' ? item.split(',').map((part) => part.trim()) : [item],
  );
/** OD-26 list filters shared by the parcel list, status counts and Today's work. */
export class ParcelFilterExtrasDto {
  @IsOptional()
  @Transform(statusList)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(16)
  @IsIn(Object.keys(TRANSITIONS), { each: true })
  statuses?: string[];
  /** Parcels with no driver. */
  @IsOptional() @Transform(booleanQuery) @IsBoolean() unassigned?: boolean;
}
const SHARED_FILTERS = [
  'merchantId',
  'workerId',
  'city',
  'status',
  'currency',
  'search',
  'from',
  'to',
] as const;
export const PARCEL_LIST_SORTS = [
  'createdAt',
  'updatedAt',
  'trackingNumber',
  'scheduledAt',
  'status',
  'codMinor',
  'city',
] as const;
export class ParcelListDto extends IntersectionType(
  OmitType(PageDto, ['sort'] as const),
  ParcelFilterExtrasDto,
) {
  @IsOptional() @IsIn(PARCEL_LIST_SORTS) sort: (typeof PARCEL_LIST_SORTS)[number] =
    'createdAt';
}
export class StatusCountsQueryDto extends IntersectionType(
  PickType(PageDto, SHARED_FILTERS),
  ParcelFilterExtrasDto,
) {}
export class DashboardQueryDto extends IntersectionType(
  PickType(PageDto, SHARED_FILTERS),
  ParcelFilterExtrasDto,
) {
  /** OD-31: limit recent activity to important events. */
  @IsOptional() @Transform(booleanQuery) @IsBoolean() importantOnly?: boolean;
}
export class BulkAssignmentItemDto extends RevisionDto {
  @IsUUID() id!: string;
}
export class BulkAssignmentDto {
  @IsUUID() workerId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((item: BulkAssignmentItemDto) => item?.id)
  @ValidateNested({ each: true })
  @Type(() => BulkAssignmentItemDto)
  items!: BulkAssignmentItemDto[];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
}
