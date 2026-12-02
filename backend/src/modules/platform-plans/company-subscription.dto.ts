import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  EXCEPTION_VALUE_MAX,
  LIMIT_KEYS,
  NOTE_MAX,
  PAYMENT_CURRENCIES,
  REASON_MAX,
} from './subscription-policy.js';

const trimmed = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** OD-62/OD-64/OD-65: the plan's current version starts today (server time, Asia/Hebron). */
export class AssignPlanDto {
  @IsUUID() planId!: string;
  @IsOptional() @IsString() @Matches(DATE) endsOn?: string | null;
  @trimmed() @IsString() @MinLength(1) @MaxLength(REASON_MAX) reason!: string;
  /** Stale-edit protection: the sequence of the assignment the editor saw. */
  @IsInt() @Min(1) expectedSequence!: number;
}

/** BR-050/OD-66: raise one limit for one company; null = unlimited. */
export class LimitExceptionDto {
  @IsIn(LIMIT_KEYS) limitKey!: string;
  @ValidateIf((_, value) => value !== null) @IsInt() @Min(0) @Max(EXCEPTION_VALUE_MAX) value!: number | null;
  @trimmed() @IsString() @MinLength(1) @MaxLength(REASON_MAX) reason!: string;
  @IsOptional() @IsString() @Matches(DATE) endsOn?: string | null;
}

/** OD-18/OD-63: a manual payment record; the amount is a decimal string in the chosen currency. */
export class RecordPaymentDto {
  @IsString() @Matches(DATE) periodFrom!: string;
  @IsString() @Matches(DATE) periodTo!: string;
  @IsString() @MaxLength(20) amount!: string;
  @IsIn(PAYMENT_CURRENCIES) currency!: string;
  @IsOptional() @trimmed() @IsString() @MaxLength(NOTE_MAX) note?: string | null;
}

export class RevisionDto {
  @IsInt() @Min(1) revision!: number;
}

/** OD-67: a void keeps the payment and records why. */
export class VoidPaymentDto extends RevisionDto {
  @trimmed() @IsString() @MinLength(1) @MaxLength(REASON_MAX) reason!: string;
}
