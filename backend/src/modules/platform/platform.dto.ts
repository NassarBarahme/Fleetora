import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, MaxLength } from 'class-validator';
import { normalizeEmailInput } from '../../common/utils/email.js';
export { AcceptStaffInvitationDto as AcceptPlatformInvitationDto } from '../staff/staff.dto.js';
export class PlatformInvitationDto {
  @Transform(normalizeEmailInput) @IsEmail() @MaxLength(254) email!: string;
}
export class PlatformMemberDto {
  @IsBoolean() active!: boolean;
}
