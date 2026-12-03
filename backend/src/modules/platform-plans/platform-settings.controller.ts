import { Body, Controller, Get, Header, Inject, Patch, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  CompanyBody as AllowedBody,
  CompanyBodyGuard as AllowedBodyGuard,
} from '../companies/company-body.guard.js';
import { GraceSettingDto } from './platform-settings.dto.js';
import { PlatformSettingsRepository } from './platform-settings.repository.js';

/** OD-95/OD-96: platform-wide subscription settings; SUPER_ADMIN only (OD-55). */
@Controller('platform/settings')
@UseGuards(AccessTokenGuard, AllowedBodyGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class PlatformSettingsController {
  constructor(@Inject(PlatformSettingsRepository) private readonly settings: PlatformSettingsRepository) {}

  @Get() @Header('Cache-Control', 'private, no-store') read(@GetCurrentUser() actor: TokenPayload) {
    return this.settings.read(actor);
  }

  @Patch()
  @AllowedBody('graceDays', 'revision')
  @Header('Cache-Control', 'no-store')
  save(@GetCurrentUser() actor: TokenPayload, @Body() input: GraceSettingDto) {
    return this.settings.saveGraceDays(actor, { graceDays: input.graceDays, revision: input.revision });
  }
}
