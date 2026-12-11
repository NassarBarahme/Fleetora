import path from 'node:path';
import { rm } from 'node:fs/promises';
import { Temporal } from 'temporal-polyfill';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { readPodConfig, type PodConfig } from './pod-config.js';
import { EncryptedDiskStorage, type ProofStorage } from './proof-storage.js';

export const PROOF_POLICIES = ['NONE', 'RECIPIENT_NAME', 'PHOTO'] as const;
export type ProofPolicy = (typeof PROOF_POLICIES)[number];
export const RECIPIENT_NAME_MIN = 2;
export const RECIPIENT_NAME_MAX = 80;
/** Unattached uploads older than this are removed by the purge (they were never a proof). */
const ORPHAN_HOURS = 24;

type Db = PrismaService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Orm = Tx['orm']['public'];
type ParcelRef = { id: string; companyId: string; merchantId: string | null; status: string; custody: string; locationLabel: string | null };
export type PendingProof = { recipientName: string; photoId: string | null };

const asPolicy = (value: unknown): ProofPolicy =>
  PROOF_POLICIES.find((policy) => policy === value) ?? 'NONE';
const proofConflict = (code: 'PROOF_REQUIRED' | 'PROOF_INVALID') =>
  new ConflictException({
    message: code === 'PROOF_REQUIRED' ? 'This delivery needs its proof' : 'The proof is not valid for this delivery',
    code,
  });
const instant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * OD-235: proof of delivery. The policy is the merchant override, then the
 * company default; with DRIVER_POD_ENABLED off (or no key) it is always NONE,
 * so every endpoint behaves exactly as before. Photos are encrypted at rest
 * under random storage keys and purged after the retention period.
 */
@Injectable()
export class ProofsService {
  private readonly logger = new Logger(ProofsService.name);
  readonly config: PodConfig;
  private readonly storage: ProofStorage | null;
  private readonly directory: string;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    /** Optional: a module built without configuration has the feature off. */
    @Optional() @Inject(ConfigService) config?: ConfigService,
  ) {
    // Startup validation: a malformed key or retention value stops the module.
    this.config = readPodConfig((name) => config?.get<string>(name));
    this.directory = path.resolve(this.config.storageDir);
    this.storage = this.config.key ? new EncryptedDiskStorage(this.directory, this.config.key) : null;
    if (this.config.warning) this.logger.warn(this.config.warning);
  }

  get enabled() {
    return this.config.enabled;
  }

  get photoStorage(): ProofStorage {
    if (!this.storage) throw new ServiceUnavailableException({ message: 'Proof storage is not configured', code: 'PROOF_STORAGE_UNAVAILABLE' });
    return this.storage;
  }

  /** The policy of one parcel: the merchant override, then the company default; NONE when off. */
  async policyFor(orm: Orm, companyId: string, merchantId: string | null): Promise<ProofPolicy> {
    if (!this.enabled) return 'NONE';
    if (merchantId) {
      const override = await orm.MerchantProofPolicy.where({ merchantId, companyId }).select('policy').first();
      if (override) return asPolicy(override.policy);
    }
    return this.companyPolicy(orm, companyId);
  }

  async companyPolicy(orm: Orm, companyId: string): Promise<ProofPolicy> {
    const company = await orm.Company.where({ id: companyId }).select('proofOfDeliveryPolicy').first();
    return asPolicy(company?.proofOfDeliveryPolicy);
  }

  /** The driver app-config value: the company default while the feature is on, else nothing. */
  async appConfigPolicy(companyId: string): Promise<ProofPolicy | undefined> {
    return this.enabled ? this.companyPolicy(this.prisma.db.orm.public, companyId) : undefined;
  }

  /** Batched for a task page: parcel id → policy (two queries whatever the page size). */
  async policiesFor(companyId: string, rows: readonly { id: string; merchantId: string | null }[]) {
    const result = new Map<string, ProofPolicy>();
    if (!this.enabled || rows.length === 0) return result;
    const orm = this.prisma.db.orm.public;
    const fallback = await this.companyPolicy(orm, companyId);
    const merchants = [...new Set(rows.flatMap((row) => (row.merchantId ? [row.merchantId] : [])))];
    const overrides = merchants.length
      ? await orm.MerchantProofPolicy.where({ companyId }).where((p) => p.merchantId.in(merchants)).select('merchantId', 'policy').all()
      : [];
    const byMerchant = new Map(overrides.map((row) => [row.merchantId, asPolicy(row.policy)]));
    for (const row of rows) result.set(row.id, (row.merchantId && byMerchant.get(row.merchantId)) || fallback);
    return result;
  }

  /**
   * The proof a delivered action must carry, checked inside the delivery's
   * transaction. NONE (or off): null and the request's proof fields are
   * ignored. Otherwise 409 PROOF_REQUIRED when a piece is missing and
   * PROOF_INVALID when it is wrong.
   */
  async deliveryProof(
    tx: Tx,
    actorUserId: string,
    parcel: ParcelRef,
    input: { recipientName?: string; proofId?: string },
  ): Promise<PendingProof | null> {
    const policy = await this.policyFor(tx.orm.public, parcel.companyId, parcel.merchantId);
    if (policy === 'NONE') return null;
    const name = input.recipientName?.trim() ?? '';
    if (!name) throw proofConflict('PROOF_REQUIRED');
    if (name.length < RECIPIENT_NAME_MIN || name.length > RECIPIENT_NAME_MAX) throw proofConflict('PROOF_INVALID');
    if (policy === 'RECIPIENT_NAME') return { recipientName: name, photoId: null };
    if (!input.proofId) throw proofConflict('PROOF_REQUIRED');
    const photo = await tx.orm.public.ProofPhoto.where({
      id: input.proofId,
      companyId: parcel.companyId,
      shipmentId: parcel.id,
      actorId: actorUserId,
    }).first();
    if (!photo || photo.attachedAt || photo.purgedAt || !photo.storageKey) throw proofConflict('PROOF_INVALID');
    return { recipientName: name, photoId: photo.id };
  }

  /** Records the proof with the delivered attempt just written, in the same transaction. */
  async attachDeliveryProof(tx: Tx, actorUserId: string, parcel: ParcelRef, proof: PendingProof) {
    const attempt = await tx.orm.public.ParcelAttempt.where({ companyId: parcel.companyId, shipmentId: parcel.id, outcome: 'DELIVERED' })
      .orderBy([(a) => a.createdAt.desc(), (a) => a.id.desc()])
      .first();
    if (!attempt) throw new Error('Delivered attempt missing');
    await tx.orm.public.DeliveryProof.create({
      companyId: parcel.companyId,
      shipmentId: parcel.id,
      attemptId: attempt.id,
      recipientName: proof.recipientName,
      photoId: proof.photoId,
      actorId: actorUserId,
    });
    if (proof.photoId)
      await tx.orm.public.ProofPhoto.where({ id: proof.photoId, companyId: parcel.companyId }).update({ attachedAt: Temporal.Now.instant() });
  }

  private latestProof(companyId: string, shipmentId: string) {
    return this.prisma.db.orm.public.DeliveryProof.where({ companyId, shipmentId })
      .orderBy([(p) => p.createdAt.desc(), (p) => p.id.desc()])
      .first();
  }

  /** The driver's own view after delivering: the name and the time, never the photo. */
  async driverView(companyId: string, shipmentId: string) {
    const proof = await this.latestProof(companyId, shipmentId);
    return proof ? { recipientName: proof.recipientName, recordedAt: proof.createdAt.toString(), photo: proof.photoId !== null } : null;
  }

  /** Staff metadata (COMPANY_ADMIN and OPERATIONS only, decided by the caller). */
  async staffView(companyId: string, shipmentId: string) {
    const proof = await this.latestProof(companyId, shipmentId);
    if (!proof) return null;
    const photo = proof.photoId
      ? await this.prisma.db.orm.public.ProofPhoto.where({ id: proof.photoId, companyId }).first()
      : null;
    return {
      recipientName: proof.recipientName,
      recordedAt: proof.createdAt.toString(),
      photo: photo && !photo.purgedAt && photo.byteSize !== null ? { takenAt: photo.createdAt.toString(), byteSize: photo.byteSize } : null,
      purged: proof.purgedAt !== null,
    };
  }

  /** The decrypted photo of a parcel's latest proof; every successful read is audited. */
  async staffPhoto(actor: TokenPayload, companyId: string, shipmentId: string) {
    if (!['COMPANY_ADMIN', 'OPERATIONS'].includes(actor.role))
      throw new ForbiddenException('Operation is not permitted');
    const proof = await this.latestProof(companyId, shipmentId);
    const photo = proof?.photoId
      ? await this.prisma.db.orm.public.ProofPhoto.where({ id: proof.photoId, companyId }).first()
      : null;
    if (!photo?.storageKey || photo.purgedAt) throw new NotFoundException('Proof photo not found');
    const bytes = await this.photoStorage.get(photo.storageKey);
    await this.prisma.db.orm.public.CompanyAccessEvent.create({
      companyId,
      actorId: actor.sub,
      action: 'PROOF_PHOTO_VIEWED',
      // Ids only: never the recipient, the tracking number or the image.
      details: { shipmentId, photoId: photo.id },
    });
    return bytes;
  }

  /** For tests and tooling: the decrypted bytes behind a storage key. */
  readStored(storageKey: string) {
    return this.photoStorage.get(storageKey);
  }

  private async removeFile(storageKey: string) {
    if (this.storage) return this.storage.remove(storageKey);
    // Without a key a file can still be deleted.
    if (/^[0-9a-f-]{36}$/.test(storageKey))
      await rm(path.join(this.directory, storageKey.slice(0, 2), `${storageKey}.bin`), { force: true });
  }

  /**
   * OD-235 retention, idempotent: photos older than the retention days, and
   * unattached uploads older than a day, lose their file and size; proofs
   * older than the retention days lose the recipient name and leave one
   * PROOF_PURGED history row. The delivery itself is never changed.
   */
  async purge(now: Date = new Date()) {
    const orm = this.prisma.db.orm.public;
    const cutoff = instant(new Date(now.getTime() - this.config.retentionDays * 86_400_000));
    const orphanCutoff = instant(new Date(now.getTime() - ORPHAN_HOURS * 3_600_000));
    const expired = await orm.ProofPhoto.where((p) => p.purgedAt.isNull()).where((p) => p.createdAt.lt(cutoff)).all();
    const orphans = await orm.ProofPhoto.where((p) => p.purgedAt.isNull()).where((p) => p.attachedAt.isNull()).where((p) => p.createdAt.lt(orphanCutoff)).all();
    const photos = new Map([...expired, ...orphans].map((photo) => [photo.id, photo]));
    const stamp = instant(now);
    for (const photo of photos.values()) {
      if (photo.storageKey) await this.removeFile(photo.storageKey);
      await orm.ProofPhoto.where({ id: photo.id }).update({ storageKey: null, byteSize: null, width: null, height: null, purgedAt: stamp });
    }
    const proofs = await orm.DeliveryProof.where((p) => p.purgedAt.isNull()).where((p) => p.createdAt.lt(cutoff)).all();
    for (const proof of proofs)
      await this.prisma.db.transaction(async (tx) => {
        const updated = await tx.orm.public.DeliveryProof.where({ id: proof.id }).where((p) => p.purgedAt.isNull()).update({ recipientName: null, purgedAt: stamp });
        if (!updated) return;
        const parcel = await tx.orm.public.Shipment.where({ id: proof.shipmentId, companyId: proof.companyId }).first();
        if (parcel)
          await tx.orm.public.ShipmentHistory.create({
            shipmentId: parcel.id,
            event: 'PROOF_PURGED',
            actorId: null,
            fromStatus: parcel.status,
            toStatus: parcel.status,
            note: null,
            custody: parcel.custody,
            locationLabel: parcel.locationLabel,
          });
      });
    return { photos: photos.size, proofs: proofs.length };
  }
}
