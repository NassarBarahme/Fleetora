import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
} from 'class-validator';
import { INCIDENT_STATUSES, INCIDENT_TYPES, type IncidentStatus, type IncidentType } from './incident-rules.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const bool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;
const number = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

/** OD-245: the multipart text fields of a new report (the photos come in `photos`). */
export class CreateIncidentDto {
  @IsIn(INCIDENT_TYPES) type!: IncidentType;
  /** Checked for 10..1000 characters after trimming by the service. */
  @IsString() @MaxLength(4000) description!: string;
  @IsOptional() @IsString() @MaxLength(64) occurredAt?: string;
  @IsOptional() @IsUUID() parcelId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() injuries?: boolean;
  @IsOptional() @Transform(number) @IsNumber() latitude?: number;
  @IsOptional() @Transform(number) @IsNumber() longitude?: number;
}

export class IncidentPageDto {
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

/** Staff list filters (OD-245). Dates filter `occurredAt` (inclusive bounds). */
export class StaffIncidentListDto extends IncidentPageDto {
  @IsOptional() @IsIn(INCIDENT_STATUSES) status?: IncidentStatus;
  @IsOptional() @IsIn(INCIDENT_TYPES) type?: IncidentType;
  @IsOptional() @IsUUID() workerId?: string;
  @IsOptional() @IsUUID() parcelId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() injuries?: boolean;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
}

export class IncidentStatusDto {
  @IsIn(INCIDENT_STATUSES) status!: IncidentStatus;
  @Type(() => Number) @IsInt() @Min(1) revision!: number;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 1000) note?: string;
}

export class IncidentNoteDto {
  @Transform(trim) @IsString() @Length(1, 1000) body!: string;
}
