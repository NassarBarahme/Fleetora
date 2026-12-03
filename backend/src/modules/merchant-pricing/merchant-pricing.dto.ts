import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class PricingPageDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
}
export class ZoneInputDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(100) city!: string;
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) baseFee!: string;
  // OD-02: optional; when sent it must equal the company currency.
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class ZoneEditDto extends ZoneInputDto {
  @IsInt() @Min(1) revision!: number;
}
export class PlanInputDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  // OD-02: optional; when sent it must equal the company currency.
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class PlanEditDto extends PlanInputDto {
  @IsInt() @Min(1) revision!: number;
}
export class TariffInputDto {
  @IsInt() @Min(1) revision!: number;
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) fee!: string;
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) discount = '0';
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) promotionDiscount = '0';
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  promotionLabel?: string;
}
export class AssignMerchantPlanDto {
  @IsUUID() planId!: string;
  @IsInt() @Min(1) revision!: number;
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) discountAmount = '0';
}
export class PricingPreviewDto {
  @IsUUID() merchantId!: string;
  @IsUUID() zoneId!: string;
  @IsString() @Matches(/^\d{1,14}(?:\.\d{1,3})?$/) finalCustomerAmount!: string;
}
export class ZoneLocalityDto {
  // OD-105 platform locality id (ps-localities.v1 ids), e.g. "ramallah".
  @IsString() @MaxLength(80) @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) localityId!: string;
}
const MONEY = /^\d{1,14}(?:\.\d{1,3})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Phase 4 PR-3: merchant pricing terms proposed by the company (OD-100, OD-106). */
export class MerchantVersionInputDto {
  @IsUUID() planId!: string;
  /** Published plan version number; the latest when omitted. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) planVersion?: number;
  @IsString() @Matches(MONEY) discountAmount = '0';
  @IsString() @Matches(MONEY) returnFee!: string;
  @IsIn(['NONE', 'ON_MERCHANT_HANDOFF']) returnFeePolicy!: 'NONE' | 'ON_MERCHANT_HANDOFF';
  @IsString() @Matches(MONEY) failureFee = '0';
  /** Asia/Hebron calendar date the terms take effect (00:00), today or later (OD-101). */
  @IsString() @Matches(DATE) effectiveOn!: string;
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) note?: string;
  /** Propose to the merchant now instead of saving a draft. */
  @IsOptional() @IsBoolean() submit?: boolean;
}
export class MerchantVersionEditDto {
  @IsInt() @Min(1) revision!: number;
  @IsUUID() planId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) planVersion?: number;
  @IsString() @Matches(MONEY) discountAmount = '0';
  @IsString() @Matches(MONEY) returnFee!: string;
  @IsIn(['NONE', 'ON_MERCHANT_HANDOFF']) returnFeePolicy!: 'NONE' | 'ON_MERCHANT_HANDOFF';
  @IsString() @Matches(MONEY) failureFee = '0';
  @IsString() @Matches(DATE) effectiveOn!: string;
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) note?: string;
}
export class VersionRevisionDto {
  @IsInt() @Min(1) revision!: number;
}
/** OD-108: propose a published plan version to every merchant on the plan. */
export class PlanVersionProposalDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000) version!: number;
  @IsString() @Matches(DATE) effectiveOn!: string;
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) note?: string;
}
/** OD-104: the company default plan for new merchants. */
export class DefaultPlanDto {
  @IsBoolean() isDefault!: boolean;
}
