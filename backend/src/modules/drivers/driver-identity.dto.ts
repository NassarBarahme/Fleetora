import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PasswordByteLimit } from '../auth/dto/password-byte-limit.js';
import { normalizeDriverPhone } from './driver-phone.js';

export class DriverSigninDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeDriverPhone(value) : value,
  )
  @IsString()
  @MaxLength(16)
  phone!: string;
  @IsString() @IsNotEmpty() @PasswordByteLimit() password!: string;
}
export class AcceptDriverInvitationDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
  @IsString()
  @IsNotEmpty()
  @MinLength(6)
  @PasswordByteLimit()
  @Matches(/(?=.*[A-Z])/)
  password!: string;
}
export class DriverOffboardingDto {
  @IsBoolean() revokeAccess!: boolean;
}
/** OD-242: same password policy as activation and staff (6+, one uppercase, at most 72 bytes). */
export class DriverChangePasswordDto {
  @IsString() @IsNotEmpty() @PasswordByteLimit() currentPassword!: string;
  @IsString()
  @IsNotEmpty()
  @MinLength(6)
  @PasswordByteLimit()
  @Matches(/(?=.*[A-Z])/, { message: 'Password must contain at least one uppercase letter (A-Z)' })
  newPassword!: string;
}
export class DriverForgotPasswordDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeDriverPhone(value) : value,
  )
  @IsString()
  @MaxLength(16)
  phone!: string;
}
export class DriverResetPasswordDto extends DriverForgotPasswordDto {
  @IsString() @Matches(/^[0-9]{6}$/) code!: string;
  @IsString()
  @IsNotEmpty()
  @MinLength(6)
  @PasswordByteLimit()
  @Matches(/(?=.*[A-Z])/, { message: 'Password must contain at least one uppercase letter (A-Z)' })
  newPassword!: string;
}
export class DriverEmailVerifyDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
}
