import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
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

}

export class WarehouseArchiveDto {
  @IsBoolean()
  archived!: boolean;
}
