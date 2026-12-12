import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decryptProof, encryptProof } from './proof-crypto.js';

/**
 * OD-235: where delivery photos live. Keys are random ids (never a tracking
 * number or a name). The local implementation encrypts on disk; an object
 * storage implementation (S3-compatible, server-side encryption plus this
 * envelope) can replace it behind the same interface (DRIVER_BACKLOG).
 */
export interface ProofStorage {
  put(storageKey: string, data: Buffer): Promise<void>;
  get(storageKey: string): Promise<Buffer>;
  remove(storageKey: string): Promise<void>;
}

const SAFE_KEY = /^[0-9a-f-]{36}$/;

export class EncryptedDiskStorage implements ProofStorage {
  /**
   * OD-241: `purpose` (documents only) is bound into the associated data, so a
   * file cannot be read back under another purpose. Proofs pass none and keep
   * the storage key alone as associated data, exactly as before.
   */
  constructor(
    private readonly directory: string,
    private readonly key: Buffer,
    private readonly purpose?: string,
  ) {}

  private aad(storageKey: string) {
    return this.purpose ? `${this.purpose}:${storageKey}` : storageKey;
  }

  private file(storageKey: string) {
    if (!SAFE_KEY.test(storageKey)) throw new Error('Invalid storage key');
    // Two hex characters of fan-out keep any one directory small.
    return path.join(this.directory, storageKey.slice(0, 2), `${storageKey}.bin`);
  }

  async put(storageKey: string, data: Buffer) {
    const file = this.file(storageKey);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, encryptProof(this.key, this.aad(storageKey), data), { mode: 0o600, flag: 'wx' });
  }

  async get(storageKey: string) {
    return decryptProof(this.key, this.aad(storageKey), await readFile(this.file(storageKey)));
  }

  async remove(storageKey: string) {
    await rm(this.file(storageKey), { force: true });
  }
}
