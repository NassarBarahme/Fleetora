import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  checkDigitValid,
  decryptNationalId,
  encryptNationalId,
  hashNationalId,
  maskNationalId,
  normalizeNationalId,
} from './national-id.js';

// Fictional numbers built to pass or fail the Luhn check (never real people).
const VALID = '000000018';
const INVALID = '000000019';

describe('OD-240 national ID', () => {
  it('normalizes Arabic-Indic and Persian digits, spaces and dashes', () => {
    expect(normalizeNationalId('٠٠٠ ٠٠٠-٠١٨')).toBe(VALID);
    expect(normalizeNationalId('۰۰۰۰۰۰۰۱۸')).toBe(VALID);
    expect(normalizeNationalId(' 000000018 ')).toBe(VALID);
  });
  it('rejects anything that is not exactly 9 digits', () => {
    for (const bad of ['', '12345678', '1234567890', '12345678a', 'abcdefghi', '12345678.'])
      expect(normalizeNationalId(bad)).toBeNull();
  });
  it('checks the 9-digit Luhn digit (weights 1,2,1,2,… from the left)', () => {
    expect(checkDigitValid(VALID)).toBe(true);
    expect(checkDigitValid(INVALID)).toBe(false);
    expect(checkDigitValid('123456782')).toBe(true);
    expect(checkDigitValid('123456789')).toBe(false);
  });
  it('masks all but the last 3 digits', () => {
    expect(maskNationalId('782')).toBe('••••••782');
    expect(maskNationalId(null)).toBeNull();
  });
  it('encrypts with a fresh IV, binds the worker, and never stores plaintext', () => {
    const key = randomBytes(32);
    const a = encryptNationalId(key, 'worker-1', VALID);
    const b = encryptNationalId(key, 'worker-1', VALID);
    expect(a).not.toBe(b);
    expect(a).not.toContain(VALID);
    expect(Buffer.from(a, 'base64').includes(Buffer.from(VALID))).toBe(false);
    expect(decryptNationalId(key, 'worker-1', a)).toBe(VALID);
    expect(() => decryptNationalId(key, 'worker-2', a)).toThrow();
    expect(() => decryptNationalId(randomBytes(32), 'worker-1', a)).toThrow();
  });
  it('hashes per company with a keyed HMAC', () => {
    const key = randomBytes(32);
    expect(hashNationalId(key, 'c1', VALID)).toBe(hashNationalId(key, 'c1', VALID));
    expect(hashNationalId(key, 'c1', VALID)).not.toBe(hashNationalId(key, 'c2', VALID));
    expect(hashNationalId(key, 'c1', VALID)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashNationalId(key, 'c1', VALID)).not.toBe(hashNationalId(randomBytes(32), 'c1', VALID));
  });
});
