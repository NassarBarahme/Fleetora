import { randomInt, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Temporal } from 'temporal-polyfill';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { enterCompany } from '../companies/company-access.gate.js';
import { StoredFilesService } from '../files/stored-files.service.js';
import { PROFILE_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import type { UploadedDocument } from '../files/document-upload.interceptor.js';
import { identityView } from './driver-identity-data.js';
import { DRIVER_RECOVERY_CHANNEL, type DriverRecoveryChannel } from './driver-recovery-channel.js';
import { ResetAttemptLimiter } from './reset-attempt-limiter.js';
import { DriverIdentityRepository } from './driver-identity.repository.js';

export const RESET_CODE_MINUTES = 10;
export const RESET_RESEND_SECONDS = 60;
/** Per code: after this many wrong tries the code is dead. */
const CODE_MAX_ATTEMPTS = 5;

const codeInvalid = (attemptsRemaining: number) =>
  new BadRequestException({ message: 'The code is not valid', code: 'RESET_CODE_INVALID', details: { attemptsRemaining } });

/**
 * OD-242/OD-243: the driver's own account: the additive `me` identity fields,
 * the profile photo, changing the password and forgot password by email code.
 */
@Injectable()
export class DriverAccountService {
  private readonly logger = new Logger(DriverAccountService.name);
  private readonly rounds: number;
  private dummy?: Promise<string>;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StoredFilesService) private readonly files: StoredFilesService,
    @Inject(DriverIdentityRepository) private readonly identity: DriverIdentityRepository,
    @Inject(DRIVER_RECOVERY_CHANNEL) private readonly channel: DriverRecoveryChannel,
    @Inject(ResetAttemptLimiter) private readonly attempts: ResetAttemptLimiter,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.rounds = Number(config.get<string | number>('SALT_ROUNDS') ?? 10);
  }

  private async own(actor: TokenPayload) {
    if (actor.role !== 'DRIVER' || !actor.orgId) throw new UnauthorizedException();
    const account = await this.prisma.db.orm.public.DriverAccount.where({ userId: actor.sub, companyId: actor.orgId }).first();
    const worker = account ? await this.prisma.db.orm.public.Worker.where({ id: account.workerId, companyId: actor.orgId }).first() : null;
    if (!account || !worker) throw new UnauthorizedException();
    return { account, worker };
  }

  /**
   * Additive `me` fields: the ID masked, license groups, expiry and status, and
   * whether a profile photo exists. Never the full ID, the license photos or the email.
   */
  async meExtras(actor: TokenPayload) {
    const { worker } = await this.own(actor);
    const view = identityView(worker);
    return {
      nationalIdMasked: view.nationalIdMasked,
      license: { groups: view.license.groups, expiresOn: view.license.expiresOn, status: view.license.status },
      profilePhoto: view.profilePhoto,
      mustChangePassword: actor.mustChangePassword === true,
    };
  }

  async photo(actor: TokenPayload) {
    const { worker } = await this.own(actor);
    if (!worker.profilePhotoFileId) throw new NotFoundException({ message: 'No profile photo', code: 'PHOTO_NOT_SET' });
    return this.files.read(actor.orgId, worker.profilePhotoFileId, ['PROFILE_PHOTO']);
  }

  /** Own photo only, 512 px JPEG up to 300 KB; the old photo is removed after the switch commits. */
  async setPhoto(actor: TokenPayload, file: UploadedDocument | undefined) {
    if (!file) throw new BadRequestException({ message: 'Send exactly one photo in the photo field', code: 'FILE_REQUIRED' });
    const { worker } = await this.own(actor);
    if (worker.offboardedAt) throw new ForbiddenException({ message: 'Driver offboarded', code: 'DRIVER_OFFBOARDED' });
    const stored = await this.files.upload(actor.orgId, actor.sub, 'PROFILE_PHOTO', file.buffer, file.mimetype, PROFILE_PHOTO_LIMITS);
    const previous = await this.prisma.db.transaction(async (tx) => {
      await tx.execute(this.prisma.db.raw.sql`SELECT id FROM workers WHERE id=${worker.id} AND "companyId"=${actor.orgId} FOR UPDATE`.affectedCount().build());
      const current = await tx.orm.public.Worker.where({ id: worker.id, companyId: actor.orgId }).select('profilePhotoFileId').first();
      await this.files.attach(tx, actor.orgId, stored.id, ['PROFILE_PHOTO'], actor.sub);
      await tx.orm.public.Worker.where({ id: worker.id, companyId: actor.orgId }).update({ profilePhotoFileId: stored.id });
      return current?.profilePhotoFileId ?? null;
    });
    await this.files.remove(actor.orgId, previous);
    return { profilePhoto: true as const };
  }

  /**
   * OD-242: current + new password. Every session ends (authVersion + 1); a
   * fresh session is returned for this phone. Clears mustChangePassword.
   */
  async changePassword(actor: TokenPayload, currentPassword: string, newPassword: string) {
    const { account } = await this.own(actor);
    const user = await this.prisma.db.orm.public.User.where({ id: actor.sub, companyId: actor.orgId, role: 'DRIVER' }).first();
    if (!user?.isActive) throw new UnauthorizedException();
    if (!(await bcrypt.compare(currentPassword, user.password)))
      throw new BadRequestException({ message: 'The current password is not correct', code: 'CURRENT_PASSWORD_INVALID' });
    if (await bcrypt.compare(newPassword, user.password))
      throw new BadRequestException({ message: 'Choose a password different from the current one', code: 'PASSWORD_UNCHANGED' });
    const hash = await bcrypt.hash(newPassword, this.rounds);
    const replaced = await this.prisma.db.transaction(async (tx) => {
      const gate = await enterCompany(this.prisma, tx, actor.orgId, 'driver.session');
      if (!gate.decision.allowed) throw new UnauthorizedException();
      return tx.orm.public.User.where({ id: user.id, companyId: actor.orgId, password: user.password, authVersion: user.authVersion }).update({
        password: hash,
        mustChangePassword: false,
        refreshToken: null,
        authVersion: user.authVersion + 1,
      });
    });
    if (!replaced) throw new ConflictException({ message: 'Your password was changed by another request. Sign in again.', code: 'PASSWORD_CHANGED_ELSEWHERE' });
    await this.prisma.db.orm.public.DriverAccessEvent.create({ companyId: actor.orgId, workerId: account.workerId, actorId: actor.sub, action: 'DRIVER_PASSWORD_CHANGED', details: {} });
    return account.phone;
  }

  /**
   * OD-243 step 1. The answer never depends on the phone: a code is sent only
   * to an active driver with a confirmed email, at most once a minute, and the
   * email is sent without waiting so timing does not reveal it either.
   */
  async requestReset(phone: string) {
    const answer = { accepted: true as const, resendAfterSeconds: RESET_RESEND_SECONDS, expiresInMinutes: RESET_CODE_MINUTES };
    try {
      const credential = await this.identity.credential(phone);
      const user = credential?.user;
      if (!credential || !user?.isActive) return answer;
      const worker = await this.prisma.db.orm.public.Worker.where({ id: credential.workerId, companyId: credential.companyId }).first();
      if (!worker?.email || !worker.emailVerifiedAt || worker.offboardedAt) return answer;
      const orm = this.prisma.db.orm.public;
      const last = await orm.DriverPasswordReset.where({ userId: user.id, companyId: credential.companyId })
        .orderBy([(r) => r.createdAt.desc()])
        .first();
      const now = Temporal.Now.instant();
      if (last && Temporal.Instant.compare(last.createdAt.add({ seconds: RESET_RESEND_SECONDS }), now) > 0) return answer;
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const codeHash = await bcrypt.hash(code, this.rounds);
      await orm.DriverPasswordReset.where({ userId: user.id, companyId: credential.companyId }).where((r) => r.consumedAt.isNull()).updateAll({ consumedAt: now });
      await orm.DriverPasswordReset.create({ companyId: credential.companyId, userId: user.id, codeHash, expiresAt: now.add({ minutes: RESET_CODE_MINUTES }) });
      const email = worker.email;
      void this.channel.deliver(email, code, RESET_CODE_MINUTES).catch(() => this.logger.warn({ event: 'driver_reset_code.delivery_failed', channel: this.channel.name }));
    } catch {
      this.logger.warn({ event: 'driver_reset_code.request_failed' });
    }
    return answer;
  }

  /**
   * OD-243 step 2: the code (single use, 10 minutes, 5 tries per code, 5
   * failures per phone and 20 per network source per 15 minutes) and the new
   * password. Unknown phones get the same answers and the same counting.
   */
  async confirmReset(phone: string, code: string, newPassword: string, source: string | null) {
    const lock = this.attempts.locked(phone, source);
    if (lock?.scope === 'PHONE')
      throw new HttpException({ message: 'Too many attempts', code: 'RESET_CODE_LOCKED', retryAfterSeconds: lock.retryAfterSeconds }, 429);
    if (lock)
      throw new HttpException({ message: 'Too many password recovery attempts', code: 'RATE_LIMITED', retryAfterSeconds: lock.retryAfterSeconds }, 429);
    this.dummy ??= bcrypt.hash(randomBytes(16).toString('hex'), this.rounds);
    const credential = await this.identity.credential(phone);
    const user = credential?.user;
    const orm = this.prisma.db.orm.public;
    const reset = credential && user?.isActive
      ? await orm.DriverPasswordReset.where({ userId: user.id, companyId: credential.companyId }).where((r) => r.consumedAt.isNull()).orderBy([(r) => r.createdAt.desc()]).first()
      : null;
    const usable = reset && reset.attempts < CODE_MAX_ATTEMPTS && Temporal.Instant.compare(reset.expiresAt, Temporal.Now.instant()) > 0;
    const matches = await bcrypt.compare(code, usable ? reset.codeHash : await this.dummy);
    if (!credential || !user || !reset || !usable || !matches) {
      if (reset && usable) await orm.DriverPasswordReset.where({ id: reset.id, companyId: reset.companyId }).update({ attempts: reset.attempts + 1 });
      const left = this.attempts.fail(phone, source);
      if (left === 0) throw new HttpException({ message: 'Too many attempts', code: 'RESET_CODE_LOCKED', retryAfterSeconds: Math.ceil(ResetAttemptLimiter.WINDOW_MS / 1000) }, 429);
      throw codeInvalid(left);
    }
    const hash = await bcrypt.hash(newPassword, this.rounds);
    const done = await this.prisma.db.transaction(async (tx) => {
      const consumed = await tx.orm.public.DriverPasswordReset.where({ id: reset.id, companyId: reset.companyId })
        .where((r) => r.consumedAt.isNull())
        .update({ consumedAt: Temporal.Now.instant() });
      if (!consumed) return false;
      const current = await tx.orm.public.User.where({ id: user.id, companyId: credential.companyId, role: 'DRIVER' }).first();
      if (!current?.isActive) return false;
      await tx.orm.public.User.where({ id: user.id, companyId: credential.companyId }).update({
        password: hash,
        mustChangePassword: false,
        refreshToken: null,
        authVersion: current.authVersion + 1,
      });
      await tx.orm.public.DriverAccessEvent.create({ companyId: credential.companyId, workerId: credential.workerId, actorId: user.id, action: 'DRIVER_PASSWORD_RESET_BY_CODE', details: {} });
      return true;
    });
    if (!done) throw codeInvalid(this.attempts.fail(phone, source));
    this.attempts.clear(phone);
    return { reset: true as const };
  }
}
