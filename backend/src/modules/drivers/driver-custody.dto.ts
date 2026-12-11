import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';

/**
 * OD-230: how the driver identified the parcel. `MANUAL` is typed entry, the
 * only method the app has; `SCAN` is reserved for the camera scanner
 * (DRIVER_BACKLOG). `ADMIN_OVERRIDE` is never accepted from a driver.
 */
export const CUSTODY_SOURCES = ['MANUAL', 'SCAN'] as const;
export type CustodySource = (typeof CUSTODY_SOURCES)[number];

/** OD-230: at most this many items per batch request. */
export const CUSTODY_BATCH_MAX = 25;

export const CUSTODY_RESULTS = [
  'CONFIRMED',
  'ALREADY_CONFIRMED',
  'NOT_FOUND_OR_NOT_YOURS',
  'INVALID_NUMBER',
  'NOT_READY',
  'REVISION_CONFLICT',
] as const;
export type CustodyResult = (typeof CUSTODY_RESULTS)[number];

export class CustodyItemDto {
  /** Raw input; normalized and validated by custodyTrackingInput(). */
  @IsString() @MaxLength(64) trackingNumber!: string;
  /** Optional: when sent, a stale value is REVISION_CONFLICT. */
  @IsOptional() @IsInt() @Min(1) revision?: number;
}

/** `POST /driver/custody/confirm` */
export class CustodyConfirmDto extends CustodyItemDto {
  @IsOptional() @IsIn(CUSTODY_SOURCES) source?: CustodySource;
}

/** `POST /driver/custody/confirm-batch` */
export class CustodyBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CUSTODY_BATCH_MAX)
  @ValidateNested({ each: true })
  @Type(() => CustodyItemDto)
  items!: CustodyItemDto[];
  @IsOptional() @IsIn(CUSTODY_SOURCES) source?: CustodySource;
}

/** `GET /driver/custody/pending` */
export class CustodyPendingQueryDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 50;
}
