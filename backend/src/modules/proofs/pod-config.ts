/** OD-235: proof-of-delivery configuration, read once at startup. */
export type PodConfig = {
  /** DRIVER_POD_ENABLED is exactly "true" and a valid key is set. */
  enabled: boolean;
  /** 32-byte AES-256-GCM key; null when unset (never logged). */
  key: Buffer | null;
  retentionDays: number;
  storageDir: string;
  /** Why the flag is on but the feature stays off (names the variable only). */
  warning: string | null;
};

const DEFAULT_RETENTION_DAYS = 180;
export const DEFAULT_STORAGE_DIR = 'var/pod-proofs';

function parseKey(raw: string): Buffer | null {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    const key = Buffer.from(raw, 'base64');
    return key.length === 32 ? key : null;
  }
  return null;
}

/**
 * Flag off: nothing else is read and nothing is required. Flag on: a malformed
 * key stops startup (the error names the variable, never its value); a missing
 * key keeps the feature off with a warning, so photos are never stored
 * unencrypted and a local stack without a key still starts.
 */
export function readPodConfig(read: (name: string) => string | undefined): PodConfig {
  const rawDays = read('DRIVER_POD_RETENTION_DAYS')?.trim() ?? '';
  const retentionDays = rawDays === '' ? DEFAULT_RETENTION_DAYS : Number(rawDays);
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650)
    throw new Error('DRIVER_POD_RETENTION_DAYS must be a whole number of days from 1 to 3650');
  const storageDir = read('DRIVER_POD_STORAGE_DIR')?.trim() || DEFAULT_STORAGE_DIR;
  const base = { retentionDays, storageDir };
  const rawKey = read('POD_ENCRYPTION_KEY')?.trim() ?? '';
  if (read('DRIVER_POD_ENABLED') !== 'true') {
    // Off: an existing key still lets staff read and the purge delete old photos.
    return { ...base, enabled: false, key: rawKey ? parseKey(rawKey) : null, warning: null };
  }
  if (!rawKey)
    return { ...base, enabled: false, key: null, warning: 'DRIVER_POD_ENABLED is true but POD_ENCRYPTION_KEY is not set; proof of delivery stays off' };
  const key = parseKey(rawKey);
  if (!key) throw new Error('POD_ENCRYPTION_KEY must be 32 bytes as 64 hex characters or base64');
  return { ...base, enabled: true, key, warning: null };
}
