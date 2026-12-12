import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  UseGuards,
} from '@nestjs/common';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { PasswordChangeAllowed } from '../auth/decorators/driver-endpoint.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { DriverAppConfigService } from './driver-app-config.js';
import { DriverAuthService } from './driver-auth.service.js';
import { ProofsService } from '../proofs/proofs.service.js';

/**
 * DRIVER_API_V1 v1.1 `GET /driver/app-config`. Any signed-in driver with an
 * account (active, suspended or offboarded, like `auth/me`) may read it: it
 * holds no personal data, and of the company only its own custody switch
 * (OD-232), resolved from the token. Revoked access is 401 at the guard.
 * Cacheable privately for 5 minutes.
 */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver')
export class DriverAppConfigController {
  constructor(
    @Inject(DriverAppConfigService)
    private readonly appConfig: DriverAppConfigService,
    @Inject(DriverAuthService) private readonly driver: DriverAuthService,
    @Inject(ProofsService) private readonly proofs: ProofsService,
  ) {}

  // OD-242: the update gate must still work before a forced password change.
  @PasswordChangeAllowed()
  @Get('app-config')
  @Header('Cache-Control', 'private, max-age=300')
  async current(@GetCurrentUser() actor: TokenPayload) {
    if (actor.role !== 'DRIVER')
      throw new ForbiddenException({
        message: 'Driver account required',
        code: 'DRIVER_REQUIRED',
      });
    await this.driver.workerOf(actor);
    return this.appConfig.current(
      await this.driver.requiresCustodyBeforeStart(actor),
      actor.orgId ? await this.proofs.appConfigPolicy(actor.orgId) : undefined,
    );
  }
}
