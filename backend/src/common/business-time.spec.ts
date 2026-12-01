import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  BUSINESS_TIME_ZONE,
  addBusinessDays,
  businessDate,
  businessDateRange,
  businessDayEnd,
  businessDayStart,
  businessInstant,
  businessPaidAt,
} from './business-time.js';

describe('OD-29 business time (Asia/Hebron)', () => {
  it('uses Asia/Hebron as the single business zone', () => {
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Hebron');
  });
  it('maps instants to the Hebron calendar date, not UTC', () => {
    // 22:30Z on 28 Nov is 00:30 on 29 Nov in Hebron (UTC+2 in winter).
    expect(businessDate(Temporal.Instant.from('2026-11-28T22:30:00Z'))).toBe(
      '2026-11-29',
    );
    expect(businessDate(Temporal.Instant.from('2026-11-28T21:59:59Z'))).toBe(
      '2026-11-28',
    );
    // Summer time is UTC+3.
    expect(businessDate(Temporal.Instant.from('2026-07-01T21:00:00Z'))).toBe(
      '2026-07-02',
    );
  });
  it('computes winter and summer day boundaries', () => {
    expect(businessDayStart('2026-11-29').toString()).toBe(
      '2026-11-28T22:00:00Z',
    );
    expect(businessDayEnd('2026-11-29').toString()).toBe(
      '2026-11-29T21:59:59.999999Z',
    );
    expect(businessDayStart('2026-07-02').toString()).toBe(
      '2026-07-01T21:00:00Z',
    );
  });
  it('keeps a whole day across a DST change without gaps or overlaps', () => {
    for (let day = 0; day < 400; day += 1) {
      const date = addBusinessDays('2026-01-01', day);
      const next = addBusinessDays(date, 1);
      expect(
        businessDayEnd(date)
          .add({ microseconds: 1 })
          .equals(businessDayStart(next)),
      ).toBe(true);
    }
  });
  it('treats date-only bounds as Hebron days and timestamps as exact instants', () => {
    expect(businessInstant('2026-11-29').toString()).toBe(
      '2026-11-28T22:00:00Z',
    );
    expect(businessInstant('2026-11-29', true).toString()).toBe(
      '2026-11-29T21:59:59.999999Z',
    );
    expect(businessInstant('2026-11-29T10:00:00Z').toString()).toBe(
      '2026-11-29T10:00:00Z',
    );
  });
  it('rejects impossible dates and inverted ranges', () => {
    expect(() => businessInstant('2026-02-30')).toThrow('Invalid date');
    expect(() => businessInstant('not-a-date')).toThrow('Invalid date');
    expect(() =>
      businessDateRange({ from: '2026-11-30', to: '2026-11-29' }),
    ).toThrow('Invalid date range');
    expect(
      businessDateRange({
        from: '2026-11-29',
        to: '2026-11-29',
      }).to?.toString(),
    ).toBe('2026-11-29T21:59:59.999999Z');
  });
  it('OD-33 accepts the current Hebron payment date while UTC is still the previous day', () => {
    // 00:30 on 29 Nov in Hebron; UTC is still 28 Nov.
    const now = Temporal.Instant.from('2026-11-28T22:30:00Z');
    expect(businessPaidAt('2026-11-29', now).toString()).toBe(
      '2026-11-28T22:00:00Z',
    );
    expect(businessPaidAt('2026-11-28', now).toString()).toBe(
      '2026-11-27T22:00:00Z',
    );
    expect(() => businessPaidAt('2026-11-30', now)).toThrow(
      'Payment date cannot be in the future',
    );
  });
  it('OD-33 keeps exact payment instants and rejects future instants beyond one minute', () => {
    const now = Temporal.Instant.from('2026-11-28T22:30:00Z');
    expect(businessPaidAt('2026-11-28T22:30:30Z', now).toString()).toBe(
      '2026-11-28T22:30:30Z',
    );
    expect(() => businessPaidAt('2026-11-28T22:32:00Z', now)).toThrow(
      'Payment date cannot be in the future',
    );
    expect(() => businessPaidAt('2026-02-30', now)).toThrow('Invalid date');
  });
});
