import { Controller, Get, Header, Inject, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { CompanyAttentionRepository } from './company-attention.repository.js';

/** Platform dashboard needs-attention inbox; SUPER_ADMIN only (OD-55), read-only, aggregate facts (BR-049). */
@Controller('platform/attention')
@UseGuards(AccessTokenGuard)
export class CompanyAttentionController {
  constructor(@Inject(CompanyAttentionRepository) private readonly attention: CompanyAttentionRepository) {}
  @Get() @Header('Cache-Control', 'private, no-store') read(@GetCurrentUser() actor: TokenPayload) {
    return this.attention.read(actor);
  }
}
