import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { readPodConfig } from '../proofs/pod-config.js';
import { EncryptedDiskStorage } from '../proofs/proof-storage.js';
import { deriveSubkeys, type Subkeys } from './file-keys.js';
import { DocumentRejected, processDocumentPhoto, type DocumentPhotoLimits } from './document-photo.policy.js';

export const FILE_PURPOSES = ['LICENSE_FRONT', 'LICENSE_BACK', 'PROFILE_PHOTO', 'INCIDENT_PHOTO'] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

type Db = PrismaService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Unattached uploads older than this are removed by the purge (they were never used). */
const ORPHAN_HOURS = 24;

export const documentsUnavailable = () =>
  new ServiceUnavailableException({ message: 'Document storage is not configured', code: 'DOCUMENTS_UNAVAILABLE' });

/** Maps a policy rejection to the HTTP answer (413 for size, 415 for type, else 400). */
export function documentRejection(error: DocumentRejected) {
  const status = error.code === 'FILE_TOO_LARGE' ? HttpStatus.PAYLOAD_TOO_LARGE : error.code === 'FILE_TYPE' ? HttpStatus.UNSUPPORTED_MEDIA_TYPE : HttpStatus.BAD_REQUEST;
  return new HttpException({ message: 'The photo was not accepted', code: error.code }, status);
}

/**
 * OD-241: encrypted documents other than delivery proofs. The key is an HKDF
 * subkey of POD_ENCRYPTION_KEY (read whether or not DRIVER_POD_ENABLED is on);
 * without a key nothing new is stored and reads answer 503. Files live under
 * `<DRIVER_POD_STORAGE_DIR>/documents/<purpose>/`, sealed with the purpose and
 * the random storage key as associated data.
 */
@Injectable()
export class StoredFilesService {
  private readonly subkeys: Subkeys | null;
  private readonly directory: string;
  private readonly stores = new Map<FilePurpose, EncryptedDiskStorage>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(ConfigService) config?: ConfigService,
  ) {
    const pod = readPodConfig((name) => config?.get<string>(name));
    this.subkeys = pod.key ? deriveSubkeys(pod.key) : null;
    this.directory = path.resolve(pod.storageDir, 'documents');
  }

  get available() {
    return this.subkeys !== null;
  }

  /** National ID keys; 503 DOCUMENTS_UNAVAILABLE without POD_ENCRYPTION_KEY. */
  get keys(): Subkeys {
    if (!this.subkeys) throw documentsUnavailable();
    return this.subkeys;
  }

  private store(purpose: FilePurpose) {
    const key = this.keys.files;
    let store = this.stores.get(purpose);
    if (!store) {
      store = new EncryptedDiskStorage(path.join(this.directory, purpose.toLowerCase()), key, purpose);
      this.stores.set(purpose, store);
    }
    return store;
  }

  /** Validates, re-encodes and stores one photo; the row stays unattached until used. */
  async upload(companyId: string, actorId: string, purpose: FilePurpose, bytes: Buffer, contentType: string | undefined, limits: DocumentPhotoLimits) {
    const store = this.store(purpose);
    let processed;
    try {
      processed = await processDocumentPhoto(bytes, contentType, limits);
    } catch (error) {
      if (error instanceof DocumentRejected) throw documentRejection(error);
      throw error;
    }
    const storageKey = randomUUID();
    await store.put(storageKey, processed.data);
    const row = await this.prisma.db.orm.public.StoredFile.create({
      companyId,
      purpose,
      storageKey,
      byteSize: processed.data.length,
      width: processed.width,
      height: processed.height,
      actorId,
    });
    return { id: row.id, byteSize: processed.data.length };
  }

  /**
   * Marks an uploaded file as used, inside the caller's transaction. The file
   * must be this company's, of this purpose, not used yet and not deleted;
   * anything else is 400 DOCUMENT_INVALID (another company's id looks the same).
   */
  async attach(tx: Tx, companyId: string, fileId: string, purposes: readonly FilePurpose[], actorId?: string) {
    const row = await tx.orm.public.StoredFile.where({ id: fileId, companyId }).first();
    if (!row || !purposes.includes(row.purpose as FilePurpose) || row.attachedAt || row.deletedAt || !row.storageKey || (actorId && row.actorId !== actorId))
      throw new BadRequestException({ message: 'The uploaded file is not valid here', code: 'DOCUMENT_INVALID' });
    await tx.orm.public.StoredFile.where({ id: fileId, companyId }).update({ attachedAt: Temporal.Now.instant() });
  }

  /** Decrypted bytes of a live file of this company and purpose. */
  async read(companyId: string, fileId: string | null | undefined, purposes: readonly FilePurpose[]) {
    const row = fileId ? await this.prisma.db.orm.public.StoredFile.where({ id: fileId, companyId }).first() : null;
    if (!row?.storageKey || row.deletedAt || !purposes.includes(row.purpose as FilePurpose)) throw new NotFoundException('File not found');
    return this.store(row.purpose as FilePurpose).get(row.storageKey);
  }

  /** Deletes the file bytes and marks the row; idempotent. Call after the referencing change commits. */
  async remove(companyId: string, fileId: string | null | undefined) {
    if (!fileId) return;
    const row = await this.prisma.db.orm.public.StoredFile.where({ id: fileId, companyId }).first();
    if (!row || row.deletedAt) return;
    if (row.storageKey && this.subkeys) await this.store(row.purpose as FilePurpose).remove(row.storageKey);
    await this.prisma.db.orm.public.StoredFile.where({ id: fileId, companyId }).update({ storageKey: null, deletedAt: Temporal.Now.instant() });
  }

  /** Removes unattached uploads older than a day (abandoned forms). Returns the count. */
  async purgeOrphans(now: Date = new Date()) {
    const cutoff = Temporal.Instant.fromEpochMilliseconds(now.getTime() - ORPHAN_HOURS * 3_600_000);
    const rows = await this.prisma.db.orm.public.StoredFile.where((f) => f.attachedAt.isNull())
      .where((f) => f.deletedAt.isNull())
      .where((f) => f.createdAt.lt(cutoff))
      .all();
    for (const row of rows) await this.remove(row.companyId, row.id);
    return rows.length;
  }
}
