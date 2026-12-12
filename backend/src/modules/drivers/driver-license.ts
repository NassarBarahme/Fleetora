import { Temporal } from 'temporal-polyfill';
import { addBusinessDays, businessDate } from '../../common/business-time.js';

/** OD-238: the groups an administrator picks. No legal class table lives in business logic. */
export const LICENSE_GROUPS = [
  'MOTORCYCLE',
  'PRIVATE',
  'CARGO_LIGHT',
  'CARGO_HEAVY',
  'TRAILER',
  'PUBLIC_TAXI',
  'PUBLIC_BUS',
  'TRACTOR',
  'OTHER',
] as const;
export type LicenseGroup = (typeof LICENSE_GROUPS)[number];
export const LICENSE_AUTHORITIES = ['PALESTINIAN_MOTC', 'ISRAELI', 'OTHER'] as const;
export type LicenseAuthority = (typeof LICENSE_AUTHORITIES)[number];
export const LICENSE_STATUSES = ['OK', 'EXPIRING_30', 'EXPIRING_7', 'EXPIRED', 'INCOMPLETE'] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];

export function serializeLicenseGroups(groups: readonly LicenseGroup[]): string {
  return LICENSE_GROUPS.filter((group) => groups.includes(group)).join(',');
}
export function parseLicenseGroups(stored: string | null | undefined): LicenseGroup[] {
  if (!stored) return [];
  return LICENSE_GROUPS.filter((group) => stored.split(',').includes(group));
}

/** Today's calendar date in Asia/Hebron (OD-29). */
export function todayBusinessDate(now: Temporal.Instant = Temporal.Now.instant()): string {
  return businessDate(now);
}

/**
 * OD-241: calendar-date comparison in Asia/Hebron. The license is valid through
 * its expiry date; EXPIRED from the day after. EXPIRING_7 for 0..7 days left,
 * EXPIRING_30 for 8..30. Missing groups, expiry or front photo is INCOMPLETE
 * unless the date already shows it expired.
 */
export function licenseStatus(
  license: { groups: string | null; expiresOn: string | null; frontFileId: string | null },
  now: Temporal.Instant = Temporal.Now.instant(),
): LicenseStatus {
  const today = businessDate(now);
  if (license.expiresOn && license.expiresOn < today) return 'EXPIRED';
  if (!license.groups || !license.expiresOn || !license.frontFileId) return 'INCOMPLETE';
  if (license.expiresOn <= addBusinessDays(today, 7)) return 'EXPIRING_7';
  if (license.expiresOn <= addBusinessDays(today, 30)) return 'EXPIRING_30';
  return 'OK';
}

/** OD-241: only a known, past expiry blocks; missing data never does. */
export function licenseExpired(expiresOn: string | null | undefined, now: Temporal.Instant = Temporal.Now.instant()) {
  return !!expiresOn && expiresOn < businessDate(now);
}
