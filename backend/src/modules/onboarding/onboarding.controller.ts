import { Controller, Get, Header, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { OnboardingRepository } from './onboarding.repository.js';

/** OD-47/OD-49: the Company Admin "Get started" checklist on Overview. */
@ApiTags('dashboard')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('dashboard/onboarding')
export class OnboardingController {
  constructor(@Inject(OnboardingRepository) private readonly onboarding: OnboardingRepository) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@GetCurrentUser() actor: TokenPayload) {
    return this.onboarding.status(actor);
  }

  @Post('dismiss')
  @Header('Cache-Control', 'private, no-store')
  dismiss(@GetCurrentUser() actor: TokenPayload) {
    return this.onboarding.dismiss(actor);
  }
}
