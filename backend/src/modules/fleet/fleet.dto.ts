import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

function trimToNull({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() || null : value;
}

export class HeadquartersInput {
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 7 })
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 7 })
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trimToNull)
  address?: string | null;

  // Palestinian landmark-style address parts (OD-25). Locality is a display
  // label only; the coordinates remain the authoritative location.
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(trimToNull)
  locality?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trimToNull)
  street?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trimToNull)
  landmark?: string | null;

  @IsInt()
  @Min(0)
  @Max(2147483646)
  expectedRevision!: number;
}
