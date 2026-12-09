import { Transform, Type } from 'class-transformer';
import { EXPIRY_WINDOWS, type ExpiryWindow } from '../platform-plans/company-attention.js';
import { SUBSCRIPTION_PHASES, type SubscriptionPhase } from '../platform-plans/subscription-phase.js';
import {
  IsBoolean,
  IsUUID,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { normalizeEmailInput } from '../../common/utils/email.js';
export { AcceptStaffInvitationDto as AcceptCompanyAdminDto } from '../staff/staff.dto.js';
export class CompanyFieldsDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
}
export class CreateCompanyDto extends CompanyFieldsDto {
  @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency!: string;
  @IsString() @MinLength(2) @MaxLength(120) adminName!: string;
  @Transform(normalizeEmailInput)
  @IsEmail()
  @MaxLength(254)
  adminEmail!: string;
}
export class CompanyProfileDto extends CompanyFieldsDto {
  @IsInt() @Min(1) revision!: number;
}
export class CompanyTransitionDto {
  @IsIn(['approve', 'reject', 'suspend', 'reactivate']) action!:
    'approve' | 'reject' | 'suspend' | 'reactivate';
  @IsInt() @Min(1) revision!: number;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
export const COMPANY_SORTS = ['name', 'createdAt', 'expiresAt'] as const;
export type CompanySort = (typeof COMPANY_SORTS)[number];

export class CompanyPageDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional()
  @IsIn(['PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED'])
  status?: string;
  /** OD-75: filter by platform plan (any version of it). */
  @IsOptional() @IsUUID() planId?: string;
  /** OD-95: subscription phase, computed at request time with the same rule as the phase badge. */
  @IsOptional() @IsIn(SUBSCRIPTION_PHASES) phase?: SubscriptionPhase;
  /** Still ACTIVE and ending within this many days. */
  @IsOptional() @Type(() => Number) @IsIn(EXPIRY_WINDOWS) expiresWithinDays?: ExpiryWindow;
  /** At or above 90% of any effective plan limit. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  nearLimit?: boolean;
  @IsOptional() @IsIn(COMPANY_SORTS) sort?: CompanySort;
  @IsOptional() @IsIn(['asc', 'desc']) direction?: 'asc' | 'desc';
}
