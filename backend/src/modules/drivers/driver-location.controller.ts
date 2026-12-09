import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ExtractJwt } from 'passport-jwt';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { DriverTelemetryService } from '../fleet/driver-telemetry.service.js';

const bearer = ExtractJwt.fromAuthHeaderAsBearerToken();

/**
 * Driver API v1 PR-4 location sharing (DRIVER_API_V1 §3.4; OD-118, OD-121).
 * The guard authenticates the access token; the signed token itself is then the
 * proof DriverTelemetryService re-verifies (PersistedDriverIdentityVerifier)
 * before and under the company lock. Bodies are passed unvalidated by the
 * global pipe: the telemetry policy rejects any unknown or identity field.
 */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver/location')
export class DriverLocationController {
  constructor(
    @Inject(DriverTelemetryService)
    private readonly telemetry: DriverTelemetryService,
  ) {}

  /** OD-138: current state, so a client that lost its session can resume or stop. */
  @Get('sharing')
  @Header('Cache-Control', 'private, no-store')
  state(@GetCurrentUser() actor: TokenPayload, @Req() request: Request) {
    return this.telemetry.sharingState(proof(actor, request));
  }

  @Post('sharing')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async start(
    @GetCurrentUser() actor: TokenPayload,
    @Req() request: Request,
    @Body() input: unknown,
  ) {
    const { sessionId, tracking } = await this.telemetry.startSharing(
      proof(actor, request),
      input,
    );
    return { sessionId, revision: tracking.revision, sharing: true };
  }

  @Delete('sharing/:sessionId')
  @Header('Cache-Control', 'private, no-store')
  async stop(
    @GetCurrentUser() actor: TokenPayload,
    @Req() request: Request,
    @Param('sessionId') sessionId: string,
  ) {
    const tracking = await this.telemetry.stopSharing(
      proof(actor, request),
      sessionId,
    );
    return { revision: tracking.revision, sharing: false };
  }

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async point(
    @GetCurrentUser() actor: TokenPayload,
    @Req() request: Request,
    @Body() input: unknown,
  ) {
    await this.telemetry.accept(proof(actor, request), input);
    return { accepted: true };
  }
}

/** Staff tokens pass the guard on driver routes; they are refused here (§2). */
function proof(actor: TokenPayload, request: Request): string {
  if (actor.role !== 'DRIVER')
    throw new ForbiddenException({
      message: 'Driver account required',
      code: 'DRIVER_REQUIRED',
    });
  const token = bearer(request);
  if (!token) throw new UnauthorizedException();
  return token;
}
