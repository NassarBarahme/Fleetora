import { describe, expect, it } from 'vitest';
import { generateTrackingNumber, isTrackingNumber, normalizeTrackingNumber, trackingSearchPattern, withTrackingNumberRetry } from './tracking-number.js';

describe('OD-27 tracking identity', () => {
  it('generates ten decimal digits with no leading zero and a Luhn checksum', () => {
    expect(generateTrackingNumber(() => 482739105)).toBe('4827391055');
    for (let i = 0; i < 200; i++) {
      const value = generateTrackingNumber();
      expect(value).toMatch(/^[1-9][0-9]{9}$/);
      expect(isTrackingNumber(value)).toBe(true);
    }
    expect(isTrackingNumber('4827391056')).toBe(false);
    expect(isTrackingNumber('0000000000')).toBe(false);
    expect(isTrackingNumber('FL-ABC')).toBe(false);
  });
  it('normalizes grouped/Arabic input without changing legacy identities or numeric width', () => {
    expect(normalizeTrackingNumber('٤٨٢ ٧٣٩ ١٠٥٥')).toBe('4827391055');
    expect(trackingSearchPattern('482 739 1055')).toBe('%4827391055%');
    expect(trackingSearchPattern('1055', true)).toBe('%1055');
    expect(trackingSearchPattern('FL-ABC')).toBe('%FL-ABC%');
  });
  it('retries the entire transaction only for tracking-number uniqueness, including a concurrent collision', async () => {
    let calls = 0;
    expect(await withTrackingNumberRetry(async () => {
      if (++calls === 1) throw { code: '23505', constraint: 'shipments_trackingNumber_key' };
      return 'committed';
    })).toBe('committed');
    expect(calls).toBe(2);
    calls = 0;
    await expect(withTrackingNumberRetry(async () => {
      calls++; throw { code: '23505', constraint: 'other_unique_key' };
    })).rejects.toMatchObject({ constraint: 'other_unique_key' });
    expect(calls).toBe(1);
  });
  it('bounds collision retries and preserves the original database failure', async () => {
    let calls = 0;
    const collision = { sqlState: '23505', message: 'duplicate key violates unique constraint "shipments_trackingNumber_key"' };
    await expect(withTrackingNumberRetry(async () => { calls++; throw collision; })).rejects.toBe(collision);
    expect(calls).toBe(10);
  });
});
