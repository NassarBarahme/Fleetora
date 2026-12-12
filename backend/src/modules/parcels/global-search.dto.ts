import { IsOptional, IsString, MaxLength } from 'class-validator';

export class GlobalSearchDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}
