import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

/** DRIVER_API_V1 §3.2: the statuses a driver task can have. */
export const DRIVER_TASK_STATUSES = [
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'FAILED_DELIVERY',
] as const;
export type DriverTaskStatus = (typeof DRIVER_TASK_STATUSES)[number];

/** `GET /driver/tasks` query (DRIVER_API_V1 §1 pagination, §3.2 filter). */
export class DriverTasksQueryDto {
  @IsOptional() @IsIn(DRIVER_TASK_STATUSES) status?: DriverTaskStatus;
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
}
