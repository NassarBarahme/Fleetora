import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { PasswordChangeAllowed } from '../auth/decorators/driver-endpoint.decorator.js';
import { documentUploadInterceptor, type UploadedDocument } from '../files/document-upload.interceptor.js';
import { PROFILE_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import { DriverAccountService } from './driver-account.service.js';
import { DriverStaffIdentityService } from './driver-staff-identity.service.js';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { RefreshTokenGuard } from '../auth/guards/refresh-token.guard.js';
import { AuthService } from '../auth/auth.service.js';
import {
  ClientSourceService,
  rateLimitSource,
  type ClientSourceRequest,
} from '../auth/client-source.js';
import { InMemorySigninRateLimiter } from '../auth/signin-rate-limiter.js';
import { InMemoryRecoveryRateLimiter } from '../auth/recovery-rate-limiter.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  AcceptDriverInvitationDto,
  DriverChangePasswordDto,
  DriverEmailVerifyDto,
  DriverForgotPasswordDto,
  DriverResetPasswordDto,
  DriverSigninDto,
} from './driver-identity.dto.js';
import { DriverAuthService } from './driver-auth.service.js';
import {
  DriverIdentityService,
  hashDriverToken,
} from './driver-identity.service.js';

function requireDriver(actor: TokenPayload) {
  if (actor.role !== 'DRIVER')
    throw new ForbiddenException({
      message: 'Driver account required',
      code: 'DRIVER_REQUIRED',
    });
}

@DriverEndpoint()
@Controller('driver')
export class DriverAuthController {
  constructor(
    @Inject(DriverAuthService) private readonly driver: DriverAuthService,
    @Inject(DriverIdentityService)
    private readonly invitations: DriverIdentityService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(InMemorySigninRateLimiter)
    private readonly signinLimiter: InMemorySigninRateLimiter,
    @Inject(InMemoryRecoveryRateLimiter)
    private readonly recoveryLimiter: InMemoryRecoveryRateLimiter,
    @Inject(ClientSourceService)
    private readonly clientSource: ClientSourceService,
    @Inject(DriverAccountService) private readonly account: DriverAccountService,
    @Inject(DriverStaffIdentityService) private readonly staffIdentity: DriverStaffIdentityService,
  ) {}
  private limit(request: ClientSourceRequest, key: string, message: string) {
    const limit = this.recoveryLimiter.consume(rateLimitSource(this.clientSource.resolve(request)), key);
    if (!limit.allowed)
      throw new HttpException({ message, code: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds }, 429);
  }
  @Public()
  @Post('auth/signin')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async signin(
    @Body() input: DriverSigninDto,
    @Req() request: ClientSourceRequest,
  ) {
    const source = rateLimitSource(this.clientSource.resolve(request));
    const limit = this.signinLimiter.consume(source, input.phone);
    if (!limit.allowed)
      throw new HttpException(
        {
          message: 'Too many sign-in attempts',
          code: 'RATE_LIMITED',
          retryAfterSeconds: limit.retryAfterSeconds,
        },
        429,
      );
    const session = await this.driver.signin(input.phone, input.password);
    this.signinLimiter.release(source, input.phone);
    return session;
  }
  @Public()
  @Post('invitations/accept')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  accept(
    @Body() input: AcceptDriverInvitationDto,
    @Req() request: ClientSourceRequest,
  ) {
    const source = rateLimitSource(this.clientSource.resolve(request));
    const limit = this.recoveryLimiter.consume(
      source,
      hashDriverToken(input.token),
    );
    if (!limit.allowed)
      throw new HttpException(
        {
          message: 'Too many activation attempts',
          code: 'RATE_LIMITED',
          retryAfterSeconds: limit.retryAfterSeconds,
        },
        429,
      );
    return this.invitations.accept(input);
  }
  @UseGuards(AccessTokenGuard)
  @PasswordChangeAllowed()
  @Get('auth/me')
  @Header('Cache-Control', 'no-store')
  async me(@GetCurrentUser() actor: TokenPayload) {
    requireDriver(actor);
    // OD-241/OD-242: additive identity fields after the v1 fields.
    return { ...(await this.driver.me(actor)), ...(await this.account.meExtras(actor)) };
  }
  /** OD-242: current + new password; other sessions end; a new session is returned. */
  @UseGuards(AccessTokenGuard)
  @PasswordChangeAllowed()
  @Post('auth/change-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async changePassword(@GetCurrentUser() actor: TokenPayload, @Body() input: DriverChangePasswordDto) {
    requireDriver(actor);
    const phone = await this.account.changePassword(actor, input.currentPassword, input.newPassword);
    return this.driver.signin(phone, input.newPassword);
  }
  /** OD-243: always the same answer; a code is emailed only when possible. */
  @Public()
  @Post('auth/forgot-password')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  forgotPassword(@Body() input: DriverForgotPasswordDto, @Req() request: ClientSourceRequest) {
    this.limit(request, `driver-reset:${input.phone}`, 'Too many password recovery requests');
    return this.account.requestReset(input.phone);
  }
  @Public()
  @Post('auth/forgot-password/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  confirmReset(@Body() input: DriverResetPasswordDto, @Req() request: ClientSourceRequest) {
    // OD-243: failures only, per phone and per source (ResetAttemptLimiter); the
    // request limiter would count successes and cap below the five tries.
    const source = rateLimitSource(this.clientSource.resolve(request));
    return this.account.confirmReset(input.phone, input.code, input.newPassword, source);
  }
  /** OD-243: the link from the confirmation email (opened through the web page). */
  @Public()
  @Post('email/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verifyEmail(@Body() input: DriverEmailVerifyDto, @Req() request: ClientSourceRequest) {
    this.limit(request, `driver-email:${input.token.slice(0, 16)}`, 'Too many attempts');
    return this.staffIdentity.verifyEmail(input.token);
  }
  @UseGuards(AccessTokenGuard)
  @Get('me/photo')
  async photo(@GetCurrentUser() actor: TokenPayload, @Res() response: Response) {
    requireDriver(actor);
    const bytes = await this.account.photo(actor);
    response
      .status(200)
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      })
      .send(bytes);
  }
  @UseGuards(AccessTokenGuard)
  @Put('me/photo')
  @UseInterceptors(documentUploadInterceptor(PROFILE_PHOTO_LIMITS.maxBytes))
  @Header('Cache-Control', 'no-store')
  setPhoto(@GetCurrentUser() actor: TokenPayload, @UploadedFile() file: UploadedDocument | undefined) {
    requireDriver(actor);
    return this.account.setPhoto(actor, file);
  }
  @UseGuards(RefreshTokenGuard)
  @Post('auth/refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async refresh(@GetCurrentUser() actor: TokenPayload & { refreshToken: string }) {
    requireDriver(actor);
    // OD-119: same user shape as sign-in (adds workerId; existing fields kept).
    const workerId = await this.driver.workerOf(actor);
    const session = await this.auth.refreshTokens(actor.sub, actor.refreshToken, true, actor.companyVersion);
    return { ...session, user: { ...session.user, workerId } };
  }
  /** Ends the presented session only; takes the refresh token as Bearer. */
  @UseGuards(RefreshTokenGuard)
  @Post('auth/logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  logout(@GetCurrentUser() actor: TokenPayload & { refreshToken: string }) {
    requireDriver(actor);
    return this.driver.logout(actor, actor.refreshToken);
  }
}
