import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { hebronMonth, usageLevel, usageView } from './usage-policy.js';

describe('OD-73 usage level against the effective limit', () => {
  it('is OK below 80%, NEAR from 80%, AT_LIMIT from 100%', () => {
    expect(usageLevel(0, 10)).toBe('OK');
    expect(usageLevel(7, 10)).toBe('OK');
    expect(usageLevel(8, 10)).toBe('NEAR');
    expect(usageLevel(9, 10)).toBe('NEAR');
    expect(usageLevel(10, 10)).toBe('AT_LIMIT');
    expect(usageLevel(14, 10)).toBe('AT_LIMIT');
  });
  it('treats a zero limit as reached and an unlimited (null) limit as unlimited', () => {
    expect(usageLevel(0, 0)).toBe('AT_LIMIT');
    expect(usageLevel(500, null)).toBe('UNLIMITED');
  });
  it('builds one usage entry per limit with count, limit and level', () => {
    expect(usageView({ maxDrivers: 12, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 }, { drivers: 12, staffUsers: 1, merchants: 40, parcelsThisMonth: 850 }))
      .toEqual([
        { key: 'drivers', limitKey: 'maxDrivers', used: 12, limit: 12, level: 'AT_LIMIT' },
        { key: 'staffUsers', limitKey: 'maxStaffUsers', used: 1, limit: 3, level: 'OK' },
        { key: 'merchants', limitKey: 'maxMerchants', used: 40, limit: null, level: 'UNLIMITED' },
        { key: 'parcelsThisMonth', limitKey: 'maxParcelsPerMonth', used: 850, limit: 1000, level: 'NEAR' },
      ]);
  });
});

describe('OD-72 current Asia/Hebron calendar month', () => {
  it('uses the Hebron date, not UTC, to pick the month', () => {
    // 22:30 UTC on 30 Nov is already 1 Dec in Hebron (UTC+2).
    const month = hebronMonth(Temporal.Instant.from('2026-11-30T22:30:00Z'));
    expect(month.month).toBe('2026-12');
    expect(month.from).toBe('2026-11-30T22:00:00Z');
    expect(month.to).toBe('2026-12-31T22:00:00Z');
  });
  it('bounds a summer month with the DST offset', () => {
    const month = hebronMonth(Temporal.Instant.from('2026-07-15T12:00:00Z'));
    expect(month.month).toBe('2026-07');
    expect(month.from).toBe('2026-06-30T21:00:00Z');
    expect(month.to).toBe('2026-07-31T21:00:00Z');
  });
});
