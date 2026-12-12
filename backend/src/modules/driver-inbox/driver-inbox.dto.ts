import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class InboxPageDto {
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

/** Either up to 100 ids or `all: true`. */
export class MarkReadDto {
  @ValidateIf((o: MarkReadDto) => o.all !== true)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids?: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  all?: boolean;
}
