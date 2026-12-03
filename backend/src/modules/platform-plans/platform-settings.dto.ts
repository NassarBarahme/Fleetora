import { IsInt, Max, Min } from 'class-validator';
import { GRACE_DAYS_MAX } from './subscription-phase.js';

/** OD-96: the platform grace length (whole days 0–90) with the editor's revision (0 = never saved). */
export class GraceSettingDto {
  @IsInt() @Min(0) @Max(GRACE_DAYS_MAX) graceDays!: number;
  @IsInt() @Min(0) revision!: number;
}
