import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { licenseStatus, parseLicenseGroups, serializeLicenseGroups } from './driver-license.js';

const at = (iso: string) => Temporal.Instant.from(iso);
// 2026-12-12 in Asia/Hebron (UTC+2 in winter).
const NOON = at('2026-12-12T10:00:00Z');

describe('OD-241 license status', () => {
  const complete = { groups: 'PRIVATE', frontFileId: 'f' };
  it.each([
    ['2026-12-11', 'EXPIRED'], // -1 day
    ['2026-12-12', 'EXPIRING_7'], // 0 days: valid through today
    ['2026-12-19', 'EXPIRING_7'], // 7
    ['2026-12-20', 'EXPIRING_30'], // 8
    ['2027-01-10', 'EXPIRING_30'], // 29
    ['2027-01-11', 'EXPIRING_30'], // 30
    ['2027-01-12', 'OK'], // 31
  ])('expiry %s → %s', (expiresOn, status) => {
    expect(licenseStatus({ ...complete, expiresOn }, NOON)).toBe(status);
  });
  it('uses the Hebron calendar date, not UTC', () => {
    // 23:30 UTC on 2026-12-11 is already 2026-12-12 in Hebron.
    expect(licenseStatus({ ...complete, expiresOn: '2026-12-11' }, at('2026-12-11T23:30:00Z'))).toBe('EXPIRED');
    expect(licenseStatus({ ...complete, expiresOn: '2026-12-11' }, at('2026-12-11T21:30:00Z'))).toBe('EXPIRING_7');
  });
  it('is INCOMPLETE without groups, expiry or front photo; expired wins over incomplete', () => {
    expect(licenseStatus({ groups: null, expiresOn: null, frontFileId: null }, NOON)).toBe('INCOMPLETE');
    expect(licenseStatus({ groups: 'PRIVATE', expiresOn: '2030-01-01', frontFileId: null }, NOON)).toBe('INCOMPLETE');
    expect(licenseStatus({ groups: null, expiresOn: '2020-01-01', frontFileId: null }, NOON)).toBe('EXPIRED');
  });
  it('stores groups as a sorted, de-duplicated set', () => {
    expect(serializeLicenseGroups(['PRIVATE', 'MOTORCYCLE', 'PRIVATE'])).toBe('MOTORCYCLE,PRIVATE');
    expect(parseLicenseGroups('MOTORCYCLE,PRIVATE')).toEqual(['MOTORCYCLE', 'PRIVATE']);
    expect(parseLicenseGroups(null)).toEqual([]);
  });
});
