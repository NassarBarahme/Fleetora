import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { TokenService } from '../auth/token/token.service.js';
import { createRefreshTokenVerifier } from '../auth/token/refresh-token-verifier.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { DriverIdentityRepository } from './driver-identity.repository.js';
import { normalizeDriverPhone } from './driver-phone.js';

@Injectable()
export class DriverAuthService {
  private dummy?: Promise<string>;
  private readonly rounds: number;
  constructor(
    @Inject(DriverIdentityRepository)
    private readonly repository: DriverIdentityRepository,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.rounds = Number(config.get<string | number>('SALT_ROUNDS') ?? 10);
    if (!Number.isInteger(this.rounds) || this.rounds < 4 || this.rounds > 31)
      throw new Error('Invalid SALT_ROUNDS');
  }
  async signin(identifier: string, password: string) {
    const phone = normalizeDriverPhone(identifier);
    const credential = await this.repository.credential(phone);
    this.dummy ??= bcrypt.hash(randomBytes(32).toString('hex'), this.rounds);
    const matches = await bcrypt.compare(
      password,
      credential?.user?.password ?? (await this.dummy),
    );
    if (!credential || !matches)
      throw new UnauthorizedException({
        message: 'Invalid credentials',
        code: 'INVALID_CREDENTIALS',
      });
    return this.repository.session(
      credential,
      async (userId, companyId, workerId, sessionVersion, companyVersion) => {
        const payload: TokenPayload = {
          sub: userId,
          email: '',
          role: 'DRIVER',
          orgId: companyId,
          sessionVersion,
          companyVersion,
        };
        const [accessToken, refreshToken] = await Promise.all([
          this.tokens.generateAccessToken(payload),
          this.tokens.generateRefreshToken(payload),
        ]);
        return {
          refreshVerifier: createRefreshTokenVerifier(refreshToken),
          result: {
            accessToken,
            refreshToken,
            user: {
              id: userId,
              role: 'DRIVER' as const,
              workerId,
              orgId: companyId,
              // OD-242: additive, only after a staff reset; the app opens the change screen.
              ...(credential.user?.mustChangePassword ? { mustChangePassword: true as const } : {}),
            },
          },
        };
      },
    );
  }
  me(actor: TokenPayload) {
    return this.repository.me(actor);
  }
  /** Resolves the linked Worker before a refresh rotates the session. */
  async workerOf(actor: TokenPayload) {
    const workerId = actor.orgId
      ? await this.repository.workerOf(actor.sub, actor.orgId)
      : null;
    if (!workerId) throw new UnauthorizedException('Driver account required');
    return workerId;
  }
  /** OD-232: the driver's own company switch; the company comes from the token only. */
  async requiresCustodyBeforeStart(actor: TokenPayload) {
    return actor.orgId
      ? this.repository.requiresCustodyBeforeStart(actor.orgId)
      : false;
  }
  async logout(actor: TokenPayload, refreshToken: string) {
    if (actor.orgId)
      await this.repository.endSession(
        actor.sub,
        actor.orgId,
        createRefreshTokenVerifier(refreshToken),
      );
    return { loggedOut: true as const };
  }
}
