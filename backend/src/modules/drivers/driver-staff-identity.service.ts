import { randomInt } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Temporal } from 'temporal-polyfill';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { company } from '../parcels/parcel-domain.js';
import { lockedFleetWrite } from '../vehicles/vehicles.repository.js';
import { StoredFilesService, documentsUnavailable, type FilePurpose } from '../files/stored-files.service.js';
import { LICENSE_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import type { UploadedDocument } from '../files/document-upload.interceptor.js';
import { EMAIL_TOKEN_DAYS, hashEmailToken, type IdentityOutcome } from './driver-identity-data.js';
import { decryptNationalId } from './national-id.js';

export type StaffDocumentKind = 'LICENSE_FRONT' | 'LICENSE_BACK' | 'PROFILE_PHOTO';
const COLUMN = { LICENSE_FRONT: 'licenseFrontFileId', LICENSE_BACK: 'licenseBackFileId', PROFILE_PHOTO: 'profilePhotoFileId' } as const;

/** OD-242: readable temporary password that meets the password policy (upper, lower, digits). */
export function temporaryPassword(): string {
  const pick = (alphabet: string, count: number) => Array.from({ length: count }, () => alphabet[randomInt(alphabet.length)]).join('');
  const chars = [...pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 3), ...pick('abcdefghijkmnpqrstuvwxyz', 3), ...pick('23456789', 4)];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

/**
 * OD-240..OD-243 staff actions on one driver's identity: document upload and
 * views, the audited national ID reveal, the admin password reset and email
 * confirmation. COMPANY_ADMIN and OPERATIONS only (`manageDrivers`);
 * ACCOUNTANT and WAREHOUSE get 403. Every view or reveal is audited with ids only.
 */
@Injectable()
export class DriverStaffIdentityService {
  private readonly logger = new Logger(DriverStaffIdentityService.name);
  private readonly rounds: number;
  private readonly frontendUrl: string;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StoredFilesService) private readonly files: StoredFilesService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.rounds = Number(config.get<string | number>('SALT_ROUNDS') ?? 10);
    this.frontendUrl = config.get<string>('FRONTEND_URL') ?? 'http://localhost:3000';
  }

  private async worker(companyId: string, workerId: string) {
    const row = await this.prisma.db.orm.public.Worker.where({ id: workerId, companyId }).first();
    if (!row) throw new NotFoundException('Driver not found');
    return row;
  }

  private audit(companyId: string, workerId: string, actorId: string, action: string, details: Record<string, string> = {}) {
    return this.prisma.db.orm.public.DriverAccessEvent.create({ companyId, workerId, actorId, action, details });
  }

  /** Upload first, reference later (on create or edit). The write gate checks role and READ_ONLY. */
  async upload(actor: TokenPayload, purpose: 'LICENSE_FRONT' | 'LICENSE_BACK', file: UploadedDocument | undefined) {
    if (!file) throw new BadRequestException({ message: 'Send exactly one photo in the photo field', code: 'FILE_REQUIRED' });
    const companyId = await lockedFleetWrite(this.prisma, actor, 'driver.edit', async (_tx, id) => id, 'manageDrivers');
    if (!this.files.available) throw documentsUnavailable();
    const stored = await this.files.upload(companyId, actor.sub, purpose, file.buffer, file.mimetype, LICENSE_PHOTO_LIMITS);
    return { companyId, fileId: stored.id, purpose };
  }

  /** The decrypted document, audited. Drivers never reach this (staff endpoint). */
  async document(actor: TokenPayload, workerId: string, kind: StaffDocumentKind) {
    const companyId = company(actor, 'manageDrivers');
    const worker = await this.worker(companyId, workerId);
    const purpose: FilePurpose = kind;
    const bytes = await this.files.read(companyId, worker[COLUMN[kind]], [purpose]);
    await this.audit(companyId, workerId, actor.sub, kind === 'PROFILE_PHOTO' ? 'DRIVER_PROFILE_PHOTO_VIEWED' : 'DRIVER_LICENSE_PHOTO_VIEWED', { kind });
    return bytes;
  }

  /** Removes one license photo (the status becomes INCOMPLETE without the front). */
  async deleteDocument(actor: TokenPayload, workerId: string, kind: 'LICENSE_FRONT' | 'LICENSE_BACK') {
    const removed = await lockedFleetWrite(this.prisma, actor, 'driver.edit', async (tx, companyId) => {
      const row = await tx.orm.public.Worker.where({ id: workerId, companyId }).select('id', COLUMN[kind]).first();
      if (!row) throw new NotFoundException('Driver not found');
      const fileId = (row as Record<string, string | null>)[COLUMN[kind]] ?? null;
      if (fileId) await tx.orm.public.Worker.where({ id: workerId, companyId }).update({ [COLUMN[kind]]: null });
      return { companyId, fileId };
    }, 'manageDrivers');
    await this.files.remove(removed.companyId, removed.fileId);
    return { companyId: removed.companyId, deleted: !!removed.fileId };
  }

  /** OD-240: the full ID for COMPANY_ADMIN and OPERATIONS, audited as NATIONAL_ID_REVEALED. */
  async reveal(actor: TokenPayload, workerId: string) {
    const companyId = company(actor, 'manageDrivers');
    const worker = await this.worker(companyId, workerId);
    if (!worker.nationalIdCipher) throw new NotFoundException({ message: 'No ID number on file', code: 'NATIONAL_ID_NOT_SET' });
    const nationalId = decryptNationalId(this.files.keys.nationalIdEncryption, workerId, worker.nationalIdCipher);
    await this.audit(companyId, workerId, actor.sub, 'NATIONAL_ID_REVEALED');
    return { companyId, nationalId };
  }

  /**
   * OD-242: a one-time temporary password, returned once and never stored in
   * clear. Every session ends; the next sign-in must change it.
   */
  async resetPassword(actor: TokenPayload, workerId: string) {
    const password = temporaryPassword();
    const hash = await bcrypt.hash(password, this.rounds);
    const companyId = await lockedFleetWrite(this.prisma, actor, 'access.revoke', async (tx, companyId) => {
      const worker = await tx.orm.public.Worker.where({ id: workerId, companyId }).select('id', 'offboardedAt').first();
      if (!worker) throw new NotFoundException('Driver not found');
      const account = await tx.orm.public.DriverAccount.where({ companyId, workerId }).first();
      const user = account ? await tx.orm.public.User.where({ id: account.userId, companyId, role: 'DRIVER' }).first() : null;
      if (!user?.isActive || worker.offboardedAt)
        throw new ConflictException({ message: 'The driver has no active app account', code: 'DRIVER_ACCOUNT_NOT_ACTIVE' });
      await tx.orm.public.User.where({ id: user.id, companyId }).update({
        password: hash,
        mustChangePassword: true,
        refreshToken: null,
        authVersion: user.authVersion + 1,
      });
      await tx.orm.public.DriverPasswordReset.where({ userId: user.id, companyId }).where((r) => r.consumedAt.isNull()).updateAll({ consumedAt: Temporal.Now.instant() });
      await tx.orm.public.DriverAccessEvent.create({ companyId, workerId, actorId: actor.sub, action: 'DRIVER_PASSWORD_RESET_BY_STAFF', details: {} });
      return companyId;
    }, 'manageDrivers');
    return { companyId, temporaryPassword: password };
  }

  /** After a committed identity write: remove replaced files and send the email link. */
  async afterWrite(actor: TokenPayload, outcome: IdentityOutcome) {
    const companyId = actor.orgId;
    for (const fileId of outcome.replacedFiles) await this.files.remove(companyId, fileId);
    if (outcome.emailConfirmation) {
      const url = new URL('/driver-email/verify', this.frontendUrl);
      url.hash = new URLSearchParams({ token: outcome.emailConfirmation.token }).toString();
      try {
        await this.mail.sendDriverEmailVerification(outcome.emailConfirmation.email, url.toString(), EMAIL_TOKEN_DAYS);
      } catch {
        // The email stays unverified; staff can save it again to resend. Never log the address or link.
        this.logger.warn({ event: 'driver_email_confirmation.failed' });
      }
    }
  }

  /** OD-243: the link in the email confirms it (public, single use, 7 days). */
  async verifyEmail(token: string) {
    if (!/^[0-9a-f]{64}$/.test(token)) throw new BadRequestException({ message: 'Invalid or expired link', code: 'EMAIL_LINK_INVALID' });
    const hash = hashEmailToken(token);
    const worker = await this.prisma.db.orm.public.Worker.where({ emailTokenHash: hash }).first();
    if (!worker?.email || !worker.emailTokenExpiresAt || Temporal.Instant.compare(worker.emailTokenExpiresAt, Temporal.Now.instant()) <= 0)
      throw new BadRequestException({ message: 'Invalid or expired link', code: 'EMAIL_LINK_INVALID' });
    const updated = await this.prisma.db.orm.public.Worker.where({ id: worker.id, companyId: worker.companyId, emailTokenHash: hash })
      .update({ emailVerifiedAt: Temporal.Now.instant(), emailTokenHash: null, emailTokenExpiresAt: null });
    if (!updated) throw new BadRequestException({ message: 'Invalid or expired link', code: 'EMAIL_LINK_INVALID' });
    return { verified: true as const };
  }
}
