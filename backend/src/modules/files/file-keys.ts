import { hkdfSync } from 'node:crypto';

/**
 * OD-241: separate keys per purpose, derived with HKDF-SHA256 from the existing
 * POD_ENCRYPTION_KEY, so no new variable exists. Delivery proofs keep using the
 * master key directly (unchanged). Losing or changing POD_ENCRYPTION_KEY makes
 * every proof, document and stored national ID unreadable: back it up.
 */
export type Subkeys = { files: Buffer; nationalIdEncryption: Buffer; nationalIdHash: Buffer };

const SALT = Buffer.from('fleetora-subkeys-v1');
const derive = (master: Buffer, info: string) => Buffer.from(hkdfSync('sha256', master, SALT, Buffer.from(info), 32));

export function deriveSubkeys(master: Buffer): Subkeys {
  return {
    files: derive(master, 'files'),
    nationalIdEncryption: derive(master, 'national-id-encryption'),
    nationalIdHash: derive(master, 'national-id-hash'),
  };
}
