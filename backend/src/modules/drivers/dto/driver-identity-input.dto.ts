import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { LICENSE_AUTHORITIES, LICENSE_GROUPS, type LicenseAuthority, type LicenseGroup } from '../driver-license.js';

const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/**
 * OD-239: the identity and license part of a driver. On POST /drivers its
 * presence selects the new-driver path (D2 fields required, checked by the
 * service); on PATCH /drivers/:id each present field is set, `null` clears an
 * optional one, an absent field is kept. Callers that send no `identity`
 * behave exactly as before.
 */
export class DriverIdentityInputDto {
  /** 9 digits; Arabic-Indic digits, spaces and dashes are normalized by the service. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  nationalId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LICENSE_GROUPS.length)
  @IsIn(LICENSE_GROUPS, { each: true })
  licenseGroups?: LicenseGroup[];

  /** Calendar date YYYY-MM-DD. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'licenseExpiresOn must be a date (YYYY-MM-DD)' })
  licenseExpiresOn?: string;

  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @Length(1, 8)
  licensePrintedCode?: string | null;

  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @Length(1, 30)
  licenseNumber?: string | null;

  @IsOptional()
  @IsIn(LICENSE_AUTHORITIES)
  licenseAuthority?: LicenseAuthority;

  @IsOptional()
  @IsUUID()
  licenseFrontFileId?: string | null;

  @IsOptional()
  @IsUUID()
  licenseBackFileId?: string | null;

  /** Recovery email; a change sends a confirmation link and is unverified until confirmed. */
  @IsOptional()
  @Transform(trimToNull)
  @IsEmail()
  @MaxLength(254)
  email?: string | null;
}

export class DriverDocumentQueryDto {
  @IsIn(['LICENSE_FRONT', 'LICENSE_BACK'])
  purpose!: 'LICENSE_FRONT' | 'LICENSE_BACK';
}
