import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/** Arabic-Indic (U+0660..) and Persian (U+06F0..) digits become Latin; spaces and dashes are dropped. */
export function normalizeNationalId(raw: string): string | null {
  const latin = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s-]/g, '');
  return /^[0-9]{9}$/.test(latin) ? latin : null;
}

/**
 * OD-240: the standard 9-digit check (Luhn): weights 1,2,1,2,… from the left,
 * the digits of each product summed, the total divisible by 10. A mismatch is
 * a warning only, never a rejection.
 */
export function checkDigitValid(id: string): boolean {
  if (!/^[0-9]{9}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const product = Number(id[i]) * (i % 2 === 0 ? 1 : 2);
    sum += product > 9 ? product - 9 : product;
  }
  return sum % 10 === 0;
}

export function maskNationalId(last3: string | null | undefined): string | null {
  return last3 ? `••••••${last3}` : null;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM, random IV, the worker id bound as associated data; base64(iv|tag|ciphertext). */
export function encryptNationalId(key: Buffer, workerId: string, id: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`national-id:${workerId}`));
  const body = Buffer.concat([cipher.update(id, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function decryptNationalId(key: Buffer, workerId: string, sealed: string): string {
  const bytes = Buffer.from(sealed, 'base64');
  if (bytes.length <= IV_BYTES + TAG_BYTES) throw new Error('Not a sealed national ID');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(`national-id:${workerId}`));
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
}

/** Keyed hash for per-company uniqueness and exact search; the company is part of the input. */
export function hashNationalId(key: Buffer, companyId: string, id: string): string {
  return createHmac('sha256', key).update(`${companyId}:${id}`).digest('hex');
}
