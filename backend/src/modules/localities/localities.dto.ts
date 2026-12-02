import { Transform, Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export const LOCALITY_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export class LocalitySearchDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  // A stored or chosen locality id is returned even when it does not match the search.
  @IsOptional() @IsString() @MaxLength(80) @Matches(LOCALITY_ID) selected?: string;
}
export class LocalityNearestDto {
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude!: number;
}
export class LocalityMatchDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(160) name!: string;
}
