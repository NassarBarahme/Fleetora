import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { Temporal } from 'temporal-polyfill';
import { trustedActivationOrigin } from '../../common/utils/frontend-url.js';
import { canonicalEmail } from '../../common/utils/email.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { FleetEvents } from '../fleet/fleet-events.js';
import { MailService } from '../mail/mail.service.js';
import { CompaniesRepository } from './companies.repository.js';
import { CompanyLogoLimiter } from './company-logo.limiter.js';
import { LogoRejected, processLogo, type LogoRejection } from './company-logo.policy.js';
import type {
  AcceptCompanyAdminDto,
  CreateCompanyDto,
  CompanyPageDto,
  CompanyCustodySettingDto,
  CompanyProofPolicyDto,
  CompanyProfileDto,
  CompanyTransitionDto,
} from './companies.dto.js';
const LOGO_REFUSALS: Record<LogoRejection, [HttpStatus, string]> = {
  LOGO_EMPTY: [HttpStatus.BAD_REQUEST, 'Choose a logo image to upload'],
  LOGO_TOO_LARGE: [HttpStatus.PAYLOAD_TOO_LARGE, 'The logo must be 1 MB or smaller'],
  LOGO_SVG: [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'SVG logos are not accepted; use a PNG, JPEG or WebP image'],
  LOGO_TYPE: [HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'The logo must be a PNG, JPEG or WebP image'],
  LOGO_INVALID: [HttpStatus.BAD_REQUEST, 'The logo file is damaged or contains extra data'],
  LOGO_DIMENSIONS: [HttpStatus.BAD_REQUEST, 'The logo must be between 128 and 2048 pixels on each side'],
};
export const companyInvitationHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
@Injectable()
export class CompaniesService {
  private readonly origin: string;
  private readonly rounds: number;
  constructor(
    @Inject(CompaniesRepository)
    private readonly repository: CompaniesRepository,
    @Inject(ConfigService) config: ConfigService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(FleetEvents) private readonly events: FleetEvents,
    @Inject(CompanyLogoLimiter) private readonly logoLimiter: CompanyLogoLimiter,
  ) {
    this.origin = trustedActivationOrigin(config);
    this.rounds = Number(config.get('SALT_ROUNDS') ?? 10);
    if (!Number.isInteger(this.rounds) || this.rounds < 4 || this.rounds > 31)
      throw new Error('Invalid SALT_ROUNDS');
  }
  list(actor: TokenPayload, query: CompanyPageDto) {
    return this.repository.list(actor, query);
  }
  details(actor: TokenPayload, id: string) {
    return this.repository.details(actor, id);
  }
  self(actor: TokenPayload, profile = false) {
    return this.repository.self(actor, profile);
  }
  usage(actor: TokenPayload) {
    return this.repository.usage(actor);
  }
  /** OD-215: authorise, then rate-limit, then decode; the image is never touched before the first two. */
  async setLogo(actor: TokenPayload, bytes: Buffer | undefined) {
    const companyId = await this.repository.authorizeLogoChange(actor);
    const limit = this.logoLimiter.consume(companyId);
    if (!limit.allowed)
      throw new HttpException(
        { message: 'Too many logo changes. Try again later', retryAfterSeconds: limit.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await this.repository.saveLogo(actor, await processLogo(bytes ?? Buffer.alloc(0)));
    } catch (error) {
      if (!(error instanceof LogoRejected)) throw error;
      const [status, message] = LOGO_REFUSALS[error.code];
      throw new HttpException({ message, code: error.code }, status);
    }
  }
  removeLogo(actor: TokenPayload) {
    return this.repository.removeLogo(actor);
  }
  readLogo(actor: TokenPayload) {
    return this.repository.readLogo(actor);
  }
  save(actor: TokenPayload, input: CompanyProfileDto, resubmit = false) {
    return this.repository.save(actor, input, resubmit);
  }
  saveCustodySetting(actor: TokenPayload, input: CompanyCustodySettingDto) {
    return this.repository.saveCustodySetting(actor, input);
  }
  saveProofPolicy(actor: TokenPayload, input: CompanyProofPolicyDto) {
    return this.repository.saveProofPolicy(actor, input);
  }
  async transition(
    actor: TokenPayload,
    id: string,
    input: CompanyTransitionDto,
  ) {
    const result = await this.repository.transition(actor, id, input);
    if (input.action === 'suspend' || input.action === 'reactivate')
      this.events.publish({
        name: 'fleet:company-access-revoked',
        data: { companyId: id },
      });
    return result;
  }
  async create(actor: TokenPayload, input: CreateCompanyDto) {
    await this.repository.authorize(actor);
    const token = randomBytes(32).toString('hex');
    // The reserved primary admin cannot sign in; no temporary password is disclosed.
    const password = await bcrypt.hash(
      randomBytes(32).toString('hex'),
      this.rounds,
    );
    const result = await this.repository.create(
      actor,
      { ...input, adminEmail: canonicalEmail(input.adminEmail) },
      password,
      {
        tokenHash: companyInvitationHash(token),
        expiresAt: Temporal.Now.instant().add({ hours: 48 }),
      },
    );
    return this.deliver(result, token);
  }
  /**
   * Resend: a new single-use invitation replaces the old one and is sent by email only. The token and
   * activation link are never part of this response; if the email fails the owner can resend again.
   */
  async reissue(actor: TokenPayload, id: string) {
    const { company, delivery } = await this.reissueWithActivationUrl(actor, id);
    return { company, delivery: delivery === 'EMAIL' ? ('EMAIL' as const) : ('FAILED' as const) };
  }
  /** Internal only (the dev seed accepts the invitation itself): never routed or returned by the API. */
  async reissueWithActivationUrl(actor: TokenPayload, id: string) {
    const token = randomBytes(32).toString('hex');
    return this.deliver(
      await this.repository.reissue(actor, id, {
        tokenHash: companyInvitationHash(token),
        expiresAt: Temporal.Now.instant().add({ hours: 48 }),
      }),
      token,
    );
  }
  revokeAdminInvitation(actor: TokenPayload, id: string) {
    return this.repository.revokeAdminInvitation(actor, id);
  }
  private async deliver(
    result: Awaited<ReturnType<CompaniesRepository['create']>>,
    token: string,
  ) {
    const url = new URL('/company/activate', this.origin);
    url.hash = new URLSearchParams({ token }).toString();
    let delivery: 'EMAIL' | 'MANUAL' = 'EMAIL';
    try {
      await this.mail.sendInvitationEmail({
        to: result.email,
        url: url.toString(),
        inviter: result.company.name,
        role: 'COMPANY_ADMIN',
        expiresAt: Temporal.Now.instant().add({ hours: 48 }).toString(),
      });
    } catch {
      delivery = 'MANUAL';
    }
    return { company: result.company, activationUrl: url.toString(), delivery };
  }
  async accept(input: AcceptCompanyAdminDto) {
    return this.repository.accept(
      companyInvitationHash(input.token),
      input.name.trim(),
      await bcrypt.hash(input.password, this.rounds),
    );
  }
}
