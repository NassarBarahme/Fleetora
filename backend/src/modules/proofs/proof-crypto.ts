import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** File layout: magic, 12-byte IV, 16-byte GCM tag, ciphertext. */
const MAGIC = Buffer.from('FPOD1');
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** OD-235: AES-256-GCM with a fresh IV; the storage key is bound as associated data. */
export function encryptProof(key: Buffer, storageKey: string, plain: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(storageKey));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** Throws on a wrong key, another storage key or any change to the file. */
export function decryptProof(key: Buffer, storageKey: string, sealed: Buffer): Buffer {
  const head = MAGIC.length;
  if (sealed.length < head + IV_BYTES + TAG_BYTES || !sealed.subarray(0, head).equals(MAGIC))
    throw new Error('Not a sealed proof file');
  const iv = sealed.subarray(head, head + IV_BYTES);
  const tag = sealed.subarray(head + IV_BYTES, head + IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(storageKey));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(head + IV_BYTES + TAG_BYTES)), decipher.final()]);
}
