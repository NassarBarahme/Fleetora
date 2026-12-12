import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { deriveSubkeys } from './file-keys.js';

describe('OD-241 HKDF subkeys from POD_ENCRYPTION_KEY', () => {
  it('derives three distinct 32-byte keys, stable for the same master and different from it', () => {
    const master = randomBytes(32);
    const a = deriveSubkeys(master);
    const b = deriveSubkeys(Buffer.from(master));
    for (const k of [a.files, a.nationalIdEncryption, a.nationalIdHash]) {
      expect(k).toHaveLength(32);
      expect(k.equals(master)).toBe(false);
    }
    expect(a.files.equals(b.files)).toBe(true);
    expect(a.files.equals(a.nationalIdEncryption)).toBe(false);
    expect(a.nationalIdEncryption.equals(a.nationalIdHash)).toBe(false);
    expect(deriveSubkeys(randomBytes(32)).files.equals(a.files)).toBe(false);
  });
});
