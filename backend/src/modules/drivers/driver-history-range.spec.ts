import { BadRequestException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { businessDay, historyRange } from './driver-history-range.js';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return (error.getResponse() as { code?: string }).code;
  }
  throw new Error('expected a 400');
};

describe('historyRange (DRIVER_API_V1 v1.1, OD-29 business days)', () => {
  // 2026-12-11 00:30 in Hebron (UTC+2) is still 2026-12-10 in UTC.
  const now = Temporal.Instant.from('2026-12-10T22:30:00Z');

  it('defaults to the last 30 business days ending today', () => {
    const range = historyRange({}, now);
    expect(range).toMatchObject({ from: '2026-11-12', to: '2026-12-11' });
    expect(range.start.toString()).toBe('2026-11-11T22:00:00Z');
    expect(range.endExclusive.toString()).toBe('2026-12-11T22:00:00Z');
  });

  it('accepts exactly 90 days and refuses 91 with HISTORY_RANGE_TOO_LARGE', () => {
    expect(historyRange({ from: '2026-09-13', to: '2026-12-11' }, now).from).toBe('2026-09-13');
    expect(code(() => historyRange({ from: '2026-09-12', to: '2026-12-11' }, now))).toBe(
      'HISTORY_RANGE_TOO_LARGE',
    );
    expect(code(() => historyRange({ from: '2026-01-01' }, now))).toBe('HISTORY_RANGE_TOO_LARGE');
  });

  it('refuses from after to and impossible dates', () => {
    expect(code(() => historyRange({ from: '2026-12-11', to: '2026-12-10' }, now))).toBe(
      'INVALID_DATE_RANGE',
    );
    expect(code(() => historyRange({ from: '2026-02-30', to: '2026-03-01' }, now))).toBe(
      'INVALID_DATE',
    );
  });

  it('builds DST-aware day windows', () => {
    // Winter UTC+2, summer UTC+3.
    const winter = businessDay('2026-12-11');
    expect(winter.start.toString()).toBe('2026-12-10T22:00:00Z');
    expect(winter.endExclusive.toString()).toBe('2026-12-11T22:00:00Z');
    const summer = businessDay('2026-07-01');
    expect(summer.start.toString()).toBe('2026-06-30T21:00:00Z');
  });
});
