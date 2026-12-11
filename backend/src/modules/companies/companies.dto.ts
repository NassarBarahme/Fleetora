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
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsUrl,
  ValidateIf,
} from 'class-validator';
import { normalizeEmailInput } from '../../common/utils/email.js';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty string clears an optional OD-212 field; every other value must pass its validators. */
const filled = (_object: unknown, value: unknown) => value !== '';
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
  /** OD-212: optional contact email of the company (not a login identity). */
  @IsOptional() @Transform(normalizeEmailInput) @ValidateIf(filled) @IsEmail() @MaxLength(254) email?: string;
  /** OD-212: http or https addresses only, no embedded credentials. */
  @IsOptional() @Transform(trimmed) @ValidateIf(filled)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true, require_valid_protocol: true, require_tld: true, disallow_auth: true })
  @MaxLength(2048)
  website?: string;
  /** OD-212: free text, no per-country validation; letters, digits, spaces and - . / _ only. */
  @IsOptional() @Transform(trimmed) @ValidateIf(filled) @MaxLength(40)
  @Matches(/^[\p{L}\p{N}][\p{L}\p{N} ./_-]*$/u, { message: 'taxNumber may contain letters, digits, spaces and - . / _ only' })
  taxNumber?: string;
}
/** OD-232: `PATCH /company/settings/custody`, COMPANY_ADMIN only; a JSON boolean, never a string. */
export class CompanyCustodySettingDto {
  @IsInt() @Min(1) revision!: number;
  @IsBoolean() requireCustodyBeforeStart!: boolean;
}
/** OD-235: `PATCH /company/settings/proof`, COMPANY_ADMIN only. */
export class CompanyProofPolicyDto {
  @IsInt() @Min(1) revision!: number;
  @IsIn(['NONE', 'RECIPIENT_NAME', 'PHOTO']) proofOfDeliveryPolicy!: 'NONE' | 'RECIPIENT_NAME' | 'PHOTO';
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
