import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsUUID,
  IsString,
  Matches,
  MaxLength,
  ValidateBy,
  ValidateIf,
  type ValidationArguments,
} from 'class-validator';
import { RevisionDto } from '../parcels/parcel.dto.js';

/** OD-120 failed-delivery reason codes (DRIVER_API_V1 §6). */
export const DRIVER_FAILURE_REASONS = [
  'CUSTOMER_UNREACHABLE',
  'CUSTOMER_NOT_AVAILABLE',
  'CUSTOMER_REFUSED',
  'CUSTOMER_REQUESTED_RESCHEDULE',
  'WRONG_ADDRESS',
  'ADDRESS_INACCESSIBLE',
  'COD_NOT_AVAILABLE',
  'DAMAGED',
  'OTHER',
] as const;
export type DriverFailureReason = (typeof DRIVER_FAILURE_REASONS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** `POST /driver/parcels/:id/start-delivery` (DRIVER_API_V1 §3.3). */
export class DriverStartDeliveryDto extends RevisionDto {}

/**
 * `POST /driver/parcels/:id/delivered` (DRIVER_API_V1 §3.3). With an amount to
 * collect and DRIVER_COD_DELIVERY_ENABLED (OD-147), `amount`, `currency` and
 * `idempotencyKey` are all required (OD-144, OD-145); the method is always CASH.
 */
export class DriverDeliveredDto extends RevisionDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsString() @MaxLength(20) amount?: string;
  @IsOptional() @IsIn(['ILS', 'USD', 'EUR', 'JOD']) currency?: string;
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{16,100}$/)
  idempotencyKey?: string;
  /**
   * OD-235 (additive): the recipient's name and the uploaded photo, checked
   * against the parcel's proof policy (2..80 after trimming is enforced there,
   * with 409 PROOF_INVALID); ignored when the policy is NONE or the flag is off.
   */
  @IsOptional() @IsString() @MaxLength(200) recipientName?: string;
  @IsOptional() @IsUUID() proofId?: string;
}

/** `POST /driver/parcels/:id/failed`: an OD-120 reason; OTHER needs a note. */
export class DriverFailedDto extends RevisionDto {
  @IsIn(DRIVER_FAILURE_REASONS) reason!: DriverFailureReason;
  @ValidateIf(
    (o: DriverFailedDto) => o.reason === 'OTHER' || o.note !== undefined,
  )
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  @NoteRequiredForOther()
  note?: string;
}

/** OD-120: OTHER carries a non-blank note; the other reasons may omit it. */
function NoteRequiredForOther() {
  return ValidateBy({
    name: 'noteRequiredForOther',
    validator: {
      validate: (note: unknown, args?: ValidationArguments) => {
        const target = args?.object;
        const other =
          !!target && 'reason' in target && target.reason === 'OTHER';
        return !other || (typeof note === 'string' && note.length > 0);
      },
      defaultMessage: () => 'note is required when reason is OTHER',
    },
  });
}
