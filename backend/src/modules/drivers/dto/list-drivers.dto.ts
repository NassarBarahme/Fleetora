import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DRIVER_LIST_GROUPS, type DriverListGroup } from '../drivers.types.js';

export const LICENSE_FILTERS = ['OK', 'EXPIRING', 'EXPIRED', 'INCOMPLETE'] as const;
export type LicenseFilter = (typeof LICENSE_FILTERS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** OD-44 tab counts use the same company and search as the list. */
export class DriverCountsDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  /** OD-241 license filter: EXPIRING is 0..30 days left (both warning levels). */
  @IsOptional()
  @IsIn(LICENSE_FILTERS)
  licenseStatus?: LicenseFilter;
}

export class ListDriversDto extends DriverCountsDto {
  /** OD-44 account-state tab; absent means All. */
  @IsOptional()
  @IsIn(DRIVER_LIST_GROUPS)
  group?: DriverListGroup;

  @Transform(({ value }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;

  @Transform(({ value }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}
