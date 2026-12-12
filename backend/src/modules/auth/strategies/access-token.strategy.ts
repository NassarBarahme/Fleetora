import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthRepository } from '../auth.repository.js';
import { TokenPayload } from '../token/token.payload.js';
import { decideCompanyAccess } from '../../companies/company-access.gate.js';
import {
  hasTokenType,
  JWT_ALGORITHM,
  readAccessTokenSecret,
} from '../token/token-secrets.js';

@Injectable()
export class AccessTokenStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    private readonly authRepository: AuthRepository,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: readAccessTokenSecret(configService),
      algorithms: [JWT_ALGORITHM],
    });
  }

  async validate(payload: TokenPayload): Promise<TokenPayload> {
    if (!hasTokenType(payload, 'access')) throw new UnauthorizedException();
    const user = await this.authRepository.findUserById(payload.sub);
    if (
      !user ||
      !user.isActive ||
      !user.isEmailVerified ||
      !(await this.authRepository.isCompanyActiveForUser(user))
    ) {
      throw new UnauthorizedException();
    }
    if ((payload.role === 'DRIVER') !== (user.role === 'DRIVER')) throw new UnauthorizedException();
    if (user.role === 'DRIVER' && (payload.sessionVersion !== user.authVersion || !(await this.authRepository.hasDriverIdentity(user.id, user.companyId)))) throw new UnauthorizedException();
    if (user.role === 'PLATFORM_ADMIN' && (payload.sessionVersion ?? 0) !== (user.authVersion ?? 0)) throw new UnauthorizedException();
    const tenant = user.role === 'PLATFORM_ADMIN' ? null : await this.authRepository.findCompanyAccess(user.companyId ?? '');
    if (user.role !== 'PLATFORM_ADMIN' && !decideCompanyAccess(tenant, user.role === 'DRIVER' ? 'driver.session' : 'session', payload.companyVersion ?? 0).allowed) throw new UnauthorizedException();
    return {
      sub: user.id,
      email: user.email ?? '',
      role: user.role,
      orgId: user.companyId ?? '',
      ...(['DRIVER', 'PLATFORM_ADMIN'].includes(user.role) ? { sessionVersion: user.authVersion ?? 0 } : {}),
      ...(tenant ? { companyStatus: tenant.approvalStatus, companyVersion: tenant.accessVersion } : {}),
      ...(user.role === 'DRIVER' && user.mustChangePassword ? { mustChangePassword: true as const } : {}),
    };
  }
}
