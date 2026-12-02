import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PLAN_DESCRIPTION_MAX,
  PLAN_LIMIT_MAX,
  PLAN_NAME_MAX,
} from './platform-plan-policy.js';

const trimmed = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
const Limit = () =>
  applyDecorators(IsOptional(), IsInt(), Min(0), Max(PLAN_LIMIT_MAX));
/** OD-60: the writable fields of one plan version. Empty limits mean unlimited. */
export class PlatformPlanFieldsDto {
  @trimmed() @IsString() @MinLength(1) @MaxLength(PLAN_NAME_MAX)
  nameAr!: string;
  @trimmed() @IsString() @MinLength(1) @MaxLength(PLAN_NAME_MAX)
  nameEn!: string;
  @IsOptional() @IsString() @MaxLength(PLAN_DESCRIPTION_MAX)
  descriptionAr?: string | null;
  @IsOptional() @IsString() @MaxLength(PLAN_DESCRIPTION_MAX)
  descriptionEn?: string | null;
  @Limit() maxDrivers?: number | null;
  @Limit() maxStaffUsers?: number | null;
  @Limit() maxMerchants?: number | null;
  @Limit() maxParcelsPerMonth?: number | null;
}
export class CreatePlatformPlanDto extends PlatformPlanFieldsDto {}
export class PlatformPlanVersionDto extends PlatformPlanFieldsDto {
  @IsInt() @Min(1) revision!: number;
}
export class PlatformPlanRevisionDto {
  @IsInt() @Min(1) revision!: number;
}
export class PlatformPlanListDto {
  @IsOptional() @IsIn(['ACTIVE', 'ARCHIVED', 'ALL'])
  status: 'ACTIVE' | 'ARCHIVED' | 'ALL' = 'ACTIVE';
  /** UX-01: plan picker search on either name (Arabic-normalized on the server). */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
