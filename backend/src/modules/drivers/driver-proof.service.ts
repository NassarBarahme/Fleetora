import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { enterCompany } from '../companies/company-access.gate.js';
import { ProofsService } from '../proofs/proofs.service.js';
import { processProofPhoto, ProofRejected, type ProofRejection } from '../proofs/proof-photo.policy.js';
import type { UploadedProof } from '../proofs/proof-upload.interceptor.js';
import { proofTooLarge } from '../proofs/proof-upload.interceptor.js';
import { databaseConflict, lockActiveDriver } from './driver-parcel.service.js';

const KEY = /^[A-Za-z0-9_-]{16,100}$/;
const REFUSALS: Record<ProofRejection, () => HttpException> = {
  PROOF_EMPTY: () => new BadRequestException({ message: 'The photo is empty', code: 'PROOF_EMPTY' }),
  PROOF_TOO_LARGE: proofTooLarge,
  PROOF_TYPE: () => new HttpException({ message: 'The photo must be a JPEG image', code: 'PROOF_TYPE' }, HttpStatus.UNSUPPORTED_MEDIA_TYPE),
  PROOF_INVALID_IMAGE: () => new BadRequestException({ message: 'The photo is damaged or contains extra data', code: 'PROOF_INVALID_IMAGE' }),
  PROOF_DIMENSIONS: () => new BadRequestException({ message: 'The photo size is not accepted', code: 'PROOF_DIMENSIONS' }),
};

/**
 * OD-235: the driver uploads one delivery photo for a parcel out for delivery
 * whose policy is PHOTO. The image is validated and re-encoded before anything
 * is locked, then stored encrypted under a random key and recorded under the
 * company lock with the persisted identity re-checked (OD-118: suspended 403).
 * The idempotency key replays the same proofId for the same bytes.
 */
@Injectable()
export class DriverProofService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ProofsService) private readonly proofs: ProofsService,
  ) {}

  async upload(actor: TokenPayload, parcelId: string, file: UploadedProof | undefined, idempotencyKey: string | undefined) {
    if (actor.role !== 'DRIVER') throw new ForbiddenException({ message: 'Driver account required', code: 'DRIVER_REQUIRED' });
    if (!actor.sub || !actor.orgId) throw new UnauthorizedException();
    if (!this.proofs.enabled) throw new ConflictException({ message: 'Proof of delivery is not enabled', code: 'PROOF_DISABLED' });
    if (!idempotencyKey || !KEY.test(idempotencyKey))
      throw new BadRequestException({ message: 'An Idempotency-Key header is required', code: 'PROOF_KEY_REQUIRED' });
    if (!file) throw new BadRequestException({ message: 'Send exactly one photo in the photo field', code: 'PROOF_FILE_REQUIRED' });
    let processed;
    try {
      processed = await processProofPhoto(file.buffer, file.mimetype);
    } catch (error) {
      if (error instanceof ProofRejected) throw REFUSALS[error.code]();
      throw error;
    }
    const companyId = actor.orgId;
    const payloadHash = createHash('sha256').update(file.buffer).digest('hex');
    const storage = this.proofs.photoStorage;
    let written: string | null = null;
    try {
      return await this.prisma.db.transaction(async (tx) => {
        const gate = await enterCompany(this.prisma, tx, companyId, 'inflight', { tokenVersion: actor.companyVersion ?? 0, audience: 'driver' });
        if (!gate.decision.allowed) throw new UnauthorizedException();
        const workerId = await lockActiveDriver(this.prisma, tx, actor, companyId);
        const previous = await tx.orm.public.ProofPhoto.where({ companyId, actorId: actor.sub, idempotencyKey }).first();
        if (previous) {
          if (previous.payloadHash === payloadHash && previous.shipmentId === parcelId) return { proofId: previous.id };
          throw new ConflictException({ message: 'This Idempotency-Key was used for another photo', code: 'IDEMPOTENCY_KEY_REUSED' });
        }
        const parcel = await tx.orm.public.Shipment.where({ id: parcelId, companyId, workerId }).first();
        if (!parcel) throw new NotFoundException({ message: 'Parcel not found', code: 'PARCEL_NOT_FOUND' });
        if (parcel.status !== 'OUT_FOR_DELIVERY')
          throw new ConflictException({ message: 'This action is not allowed for the parcel status', code: 'INVALID_TRANSITION' });
        if ((await this.proofs.policyFor(tx.orm.public, companyId, parcel.merchantId)) !== 'PHOTO')
          throw new ConflictException({ message: 'This parcel does not need a delivery photo', code: 'PROOF_NOT_REQUIRED' });
        const storageKey = randomUUID();
        await storage.put(storageKey, processed.data);
        written = storageKey;
        const row = await tx.orm.public.ProofPhoto.create({
          companyId,
          shipmentId: parcel.id,
          actorId: actor.sub,
          workerId,
          idempotencyKey,
          payloadHash,
          storageKey,
          byteSize: processed.data.length,
          width: processed.width,
          height: processed.height,
        });
        return { proofId: row.id };
      });
    } catch (error: unknown) {
      // A file whose row was not committed is removed again.
      if (written) await storage.remove(written).catch(() => undefined);
      if (error instanceof HttpException) throw error;
      if (databaseConflict(error)) {
        const replay = await this.prisma.db.orm.public.ProofPhoto.where({ companyId, actorId: actor.sub, idempotencyKey }).first();
        if (replay?.payloadHash === payloadHash && replay.shipmentId === parcelId) return { proofId: replay.id };
        throw new ConflictException({ message: 'Record changed. Reload before retrying', code: 'REVISION_CONFLICT' });
      }
      // Never the photo, the parcel or database diagnostics.
      throw new InternalServerErrorException('Operation could not be completed', { cause: error });
    }
  }
}
