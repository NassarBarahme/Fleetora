import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageDto } from '../../parcels/parcel.dto.js';

/**
 * OD-43 / UI-00 merchant tabs. Derived from existing state only:
 * ACTIVE = active and activated; PENDING_ACTIVATION = active, PENDING and an open
 * (unaccepted, unrevoked, unexpired) OWNER invitation; NO_INVITATION = active,
 * PENDING and no open OWNER invitation; PAUSED = active=false (no Suspended state).
 */
export const MERCHANT_LIST_GROUPS = [
  'ACTIVE',
  'PENDING_ACTIVATION',
  'NO_INVITATION',
  'PAUSED',
] as const;
export type MerchantListGroup = (typeof MERCHANT_LIST_GROUPS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class BusinessMerchantListDto extends PageDto {
  @IsOptional() @IsIn(MERCHANT_LIST_GROUPS) group?: MerchantListGroup;
}

/** Tab counts use the same search as the list so every count matches its tab. */
export class BusinessMerchantCountsDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100) search?: string;
}
