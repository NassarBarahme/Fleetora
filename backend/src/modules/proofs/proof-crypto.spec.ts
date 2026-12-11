import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { decryptProof, encryptProof } from './proof-crypto.js';

const key = randomBytes(32);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2048), Buffer.from([0xff, 0xd9])]);

describe('OD-235 AES-256-GCM at rest', () => {
  it('round-trips, and the stored bytes are not a JPEG and do not contain it', () => {
    const sealed = encryptProof(key, 'storage-key-1', jpeg);
    expect(sealed.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    expect(sealed.includes(jpeg.subarray(4, 64))).toBe(false);
    expect(decryptProof(key, 'storage-key-1', sealed).equals(jpeg)).toBe(true);
  });

  it('uses a fresh IV each time', () => {
    expect(encryptProof(key, 'k', jpeg).equals(encryptProof(key, 'k', jpeg))).toBe(false);
  });

  it('refuses a wrong key, another storage key (bound as AAD) and any tampering', () => {
    const sealed = encryptProof(key, 'storage-key-1', jpeg);
    expect(() => decryptProof(randomBytes(32), 'storage-key-1', sealed)).toThrow();
    expect(() => decryptProof(key, 'storage-key-2', sealed)).toThrow();
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptProof(key, 'storage-key-1', tampered)).toThrow();
    expect(() => decryptProof(key, 'storage-key-1', Buffer.from('not a sealed file'))).toThrow();
  });
});
