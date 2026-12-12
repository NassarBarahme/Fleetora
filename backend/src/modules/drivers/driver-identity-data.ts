import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import type { FleetTransaction } from '../fleet/fleet.repository.js';
import type { StoredFilesService } from '../files/stored-files.service.js';
import type { DriverIdentityInputDto } from './dto/driver-identity-input.dto.js';
import {
  licenseStatus,
  parseLicenseGroups,
  serializeLicenseGroups,
  todayBusinessDate,
  type LicenseAuthority,
  type LicenseGroup,
  type LicenseStatus,
} from './driver-license.js';
import { checkDigitValid, encryptNationalId, hashNationalId, maskNationalId, normalizeNationalId } from './national-id.js';

/** Worker columns behind the identity view (never the cipher or hash). */
export const IDENTITY_COLUMNS = [
  'nationalIdLast3',
  'licenseGroups',
  'licensePrintedCode',
  'licenseNumber',
  'licenseAuthority',
  'licenseExpiresOn',
  'licenseFrontFileId',
  'licenseBackFileId',
  'profilePhotoFileId',
  'email',
  'emailVerifiedAt',
] as const;

export type IdentityRow = {
  nationalIdLast3: string | null;
  licenseGroups: string | null;
  licensePrintedCode: string | null;
  licenseNumber: string | null;
  licenseAuthority: string | null;
  licenseExpiresOn: string | null;
  licenseFrontFileId: string | null;
  licenseBackFileId: string | null;
  profilePhotoFileId: string | null;
  email: string | null;
  emailVerifiedAt: Temporal.Instant | null;
};

export type DriverLicenseView = {
  groups: LicenseGroup[];
  printedCode: string | null;
  number: string | null;
  authority: LicenseAuthority | null;
  expiresOn: string | null;
  status: LicenseStatus;
  frontPhoto: boolean;
  backPhoto: boolean;
};

export type DriverIdentityView = {
  nationalIdMasked: string | null;
  /** False when the national ID or any required license piece is missing (D2 badge). */
  identityComplete: boolean;
  license: DriverLicenseView;
  profilePhoto: boolean;
  email: string | null;
  emailVerified: boolean;
};

export function identityView(row: IdentityRow, now?: Temporal.Instant): DriverIdentityView {
  const status = licenseStatus({ groups: row.licenseGroups, expiresOn: row.licenseExpiresOn, frontFileId: row.licenseFrontFileId }, now);
  return {
    nationalIdMasked: maskNationalId(row.nationalIdLast3),
    identityComplete: !!row.nationalIdLast3 && !!row.licenseGroups && !!row.licenseExpiresOn && !!row.licenseFrontFileId,
    license: {
      groups: parseLicenseGroups(row.licenseGroups),
      printedCode: row.licensePrintedCode,
      number: row.licenseNumber,
      authority: (row.licenseAuthority as LicenseAuthority | null) ?? null,
      expiresOn: row.licenseExpiresOn,
      status,
      frontPhoto: !!row.licenseFrontFileId,
      backPhoto: !!row.licenseBackFileId,
    },
    profilePhoto: !!row.profilePhotoFileId,
    email: row.email,
    emailVerified: !!row.email && !!row.emailVerifiedAt,
  };
}

export const EMAIL_TOKEN_DAYS = 7;
export const hashEmailToken = (token: string) => createHash('sha256').update(`driver-email:${token}`).digest('hex');

export type IdentityOutcome = {
  /** NATIONAL_ID_CHECK_DIGIT when the check digit does not match (never blocking). */
  warnings: string[];
  /** Files replaced or cleared; delete them after the transaction commits. */
  replacedFiles: string[];
  /** A new email to confirm; send the link after commit. */
  emailConfirmation: { email: string; token: string } | null;
};

const invalid = (code: string, message: string) => new BadRequestException({ message, code });

function realDate(value: string) {
  try {
    Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    throw invalid('LICENSE_EXPIRY_INVALID', 'licenseExpiresOn must be a real calendar date');
  }
}

/**
 * OD-239/OD-240/OD-241: writes the identity part of one driver inside the
 * caller's locked transaction. `create` requires the D2 fields; `update`
 * changes only what is present. Duplicate national IDs in the same company are
 * 409 DRIVER_ID_ALREADY_EXISTS; other companies are never consulted.
 */
export async function writeIdentity(
  tx: FleetTransaction,
  files: StoredFilesService,
  companyId: string,
  workerId: string,
  current: Pick<IdentityRow, 'licenseFrontFileId' | 'licenseBackFileId' | 'email'> | null,
  input: DriverIdentityInputDto,
  mode: 'create' | 'update',
): Promise<IdentityOutcome> {
  const outcome: IdentityOutcome = { warnings: [], replacedFiles: [], emailConfirmation: null };
  if (mode === 'create') {
    const missing = [
      !input.nationalId && 'nationalId',
      !input.licenseGroups?.length && 'licenseGroups',
      !input.licenseExpiresOn && 'licenseExpiresOn',
      !input.licenseFrontFileId && 'licenseFrontFileId',
    ].filter((field): field is string => !!field);
    if (missing.length)
      throw new BadRequestException({ message: `Required for a new driver: ${missing.join(', ')}`, code: 'DRIVER_IDENTITY_REQUIRED', details: { fields: missing } });
  }
  const changes: Record<string, unknown> = {};
  if (input.nationalId !== undefined) {
    const id = normalizeNationalId(input.nationalId);
    if (!id) throw invalid('NATIONAL_ID_INVALID', 'The national ID must be 9 digits');
    const keys = files.keys;
    const hash = hashNationalId(keys.nationalIdHash, companyId, id);
    const duplicate = await tx.orm.public.Worker.where({ companyId, nationalIdHash: hash })
      .where((w) => w.id.neq(workerId))
      .select('id')
      .first();
    if (duplicate) throw new ConflictException({ message: 'A driver with this ID number already exists', code: 'DRIVER_ID_ALREADY_EXISTS' });
    if (!checkDigitValid(id)) outcome.warnings.push('NATIONAL_ID_CHECK_DIGIT');
    Object.assign(changes, { nationalIdCipher: encryptNationalId(keys.nationalIdEncryption, workerId, id), nationalIdHash: hash, nationalIdLast3: id.slice(-3) });
  }
  if (input.licenseGroups !== undefined) changes['licenseGroups'] = serializeLicenseGroups(input.licenseGroups);
  if (input.licenseExpiresOn !== undefined) {
    realDate(input.licenseExpiresOn);
    if (mode === 'create' && input.licenseExpiresOn < todayBusinessDate())
      throw invalid('LICENSE_EXPIRY_PAST', 'A new driver needs a license that has not expired');
    changes['licenseExpiresOn'] = input.licenseExpiresOn;
  }
  if (input.licensePrintedCode !== undefined) changes['licensePrintedCode'] = input.licensePrintedCode;
  if (input.licenseNumber !== undefined) changes['licenseNumber'] = input.licenseNumber;
  if (input.licenseAuthority !== undefined) changes['licenseAuthority'] = input.licenseAuthority;
  else if (mode === 'create') changes['licenseAuthority'] = 'PALESTINIAN_MOTC';
  for (const [field, purpose] of [['licenseFrontFileId', 'LICENSE_FRONT'], ['licenseBackFileId', 'LICENSE_BACK']] as const) {
    const next = input[field];
    if (next === undefined || next === current?.[field]) continue;
    if (next !== null) await files.attach(tx, companyId, next, [purpose]);
    if (current?.[field]) outcome.replacedFiles.push(current[field]);
    changes[field] = next;
  }
  if (input.email !== undefined && (input.email?.toLowerCase() ?? null) !== (current?.email?.toLowerCase() ?? null)) {
    if (input.email === null) Object.assign(changes, { email: null, emailVerifiedAt: null, emailTokenHash: null, emailTokenExpiresAt: null });
    else {
      const token = randomBytes(32).toString('hex');
      Object.assign(changes, {
        email: input.email,
        emailVerifiedAt: null,
        emailTokenHash: hashEmailToken(token),
        emailTokenExpiresAt: Temporal.Now.instant().add({ hours: 24 * EMAIL_TOKEN_DAYS }),
      });
      outcome.emailConfirmation = { email: input.email, token };
    }
  }
  if (Object.keys(changes).length) await tx.orm.public.Worker.where({ id: workerId, companyId }).update(changes);
  return outcome;
}
