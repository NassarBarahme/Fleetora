import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

// OD-200: a blank optional value clears the field; it is stored as NULL, never as ''.
const optionalLine = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim().replace(/\s+/g, ' ');
  return text === '' ? null : text;
};
const optionalText = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

// The map pin is both coordinates or neither: validation of either one switches on
// as soon as the other is present.
const hasPin = (input: WarehouseInputDto) =>
  input.latitude != null || input.longitude != null;

export class WarehouseInputDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  address!: string;

  @IsOptional()
  @Transform(optionalLine)
  @IsString()
  @MaxLength(30)
  phone: string | null = null;

  @IsOptional()
  @Transform(optionalLine)
  @IsString()
  @MaxLength(120)
  contactName: string | null = null;

  @IsOptional()
  @Transform(optionalLine)
  @IsString()
  @MaxLength(300)
  openingHours: string | null = null;

  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(1000)
  instructions: string | null = null;

  @ValidateIf(hasPin)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude: number | null = null;

  @ValidateIf(hasPin)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude: number | null = null;
}

export class WarehouseArchiveDto {
  @IsBoolean()
  archived!: boolean;
}
