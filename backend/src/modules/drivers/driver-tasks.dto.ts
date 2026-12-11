import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { DRIVER_SEARCH_MAX, DRIVER_SEARCH_MIN } from './driver-search.js';

/** DRIVER_API_V1 §3.2: the statuses a driver task can have. */
export const DRIVER_TASK_STATUSES = [
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'FAILED_DELIVERY',
] as const;
export type DriverTaskStatus = (typeof DRIVER_TASK_STATUSES)[number];

/** DRIVER_API_V1 v1.1: the outcomes the history lists. */
export const DRIVER_HISTORY_STATUSES = ['DELIVERED', 'FAILED_DELIVERY'] as const;
export type DriverHistoryStatus = (typeof DRIVER_HISTORY_STATUSES)[number];

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Optional search (v1.1): 2..64 characters after trimming. */
class DriverSearchQuery {
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(DRIVER_SEARCH_MIN, DRIVER_SEARCH_MAX)
  q?: string;
}

/** `GET /driver/tasks` query (DRIVER_API_V1 §1 pagination, §3.2 filter, v1.1 `q`). */
export class DriverTasksQueryDto extends DriverSearchQuery {
  @IsOptional() @IsIn(DRIVER_TASK_STATUSES) status?: DriverTaskStatus;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
}

/** `GET /driver/tasks/history` query (DRIVER_API_V1 v1.1). */
export class DriverHistoryQueryDto extends DriverSearchQuery {
  @IsOptional() @IsIn(DRIVER_HISTORY_STATUSES) status?: DriverHistoryStatus;
  /** Business calendar dates (Asia/Hebron, OD-29), both inclusive. */
  @IsOptional() @Matches(DATE_ONLY) from?: string;
  @IsOptional() @Matches(DATE_ONLY) to?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
}

/** `GET /driver/summary/day` query (DRIVER_API_V1 v1.1). */
export class DriverDaySummaryQueryDto {
  @IsOptional() @Matches(DATE_ONLY) date?: string;
}
