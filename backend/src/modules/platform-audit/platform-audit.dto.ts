import { BadRequestException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, Validate, ValidatorConstraint, type ValidationArguments, type ValidatorConstraintInterface } from 'class-validator';
import { AUDIT_TYPES } from './audit-entry.js';

/** A real calendar day as YYYY-MM-DD (Asia/Hebron business day, OD-29). */
function calendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, date] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date;
}
@ValidatorConstraint({ name: 'calendarDay' })
class CalendarDay implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return calendarDay(value);
  }
  defaultMessage() {
    return 'must be a date as YYYY-MM-DD';
  }
}
@ValidatorConstraint({ name: 'notBeforeFrom' })
class NotBeforeFrom implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const from = (args.object as { from?: unknown }).from;
    return calendarDay(value) && (!calendarDay(from) || from <= value);
  }
  defaultMessage() {
    return 'must be a date as YYYY-MM-DD on or after from';
  }
}

/** BR-053 / OD-80: read-only platform audit log query; newest first, server-side paging with total. */
export class AuditFilterDto {
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(AUDIT_TYPES) type?: (typeof AUDIT_TYPES)[number];
  @IsOptional() @Validate(CalendarDay) from?: string;
  @IsOptional() @Validate(NotBeforeFrom) to?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class AuditPageDto extends AuditFilterDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
}

/** FR-PL-04: the CSV export takes exactly the list filters (no paging); the server caps the rows. */
export class AuditExportDto extends AuditFilterDto {}

/** UX-01 actor picker: platform team members by name (server-side search), or one id to label a URL filter. */
export class AuditActorsDto {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

/**
 * The audit routes take exactly their documented query: an unknown or paging parameter is a 400. A guard
 * reads the raw query because the global whitelist pipe would already have dropped it silently.
 */
export const AUDIT_FILTER_KEYS = ['actorId', 'companyId', 'type', 'from', 'to', 'search'] as const;
export class AllowedAuditQuery implements CanActivate {
  constructor(private readonly allowed: readonly string[]) {}
  canActivate(context: ExecutionContext) {
    const query = context.switchToHttp().getRequest<{ query?: Record<string, unknown> }>().query ?? {};
    const unknown = Object.keys(query).filter((key) => !this.allowed.includes(key));
    if (unknown.length > 0) throw new BadRequestException(`Unsupported query parameter: ${unknown.sort().join(', ')}`);
    return true;
  }
}
