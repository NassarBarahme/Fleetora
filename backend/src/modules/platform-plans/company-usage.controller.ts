import { Controller, Get, Header, Inject, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { CompanyUsageRepository } from './company-usage.repository.js';

/** OD-69..OD-73: aggregate usage against effective limits; SUPER_ADMIN only (OD-55). Display only. */
@Controller('platform/companies/:companyId/usage')
@UseGuards(AccessTokenGuard)
export class CompanyUsageController {
  constructor(@Inject(CompanyUsageRepository) private readonly usage: CompanyUsageRepository) {}
  @Get() @Header('Cache-Control', 'private, no-store') read(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    return this.usage.read(actor, companyId);
  }
}
