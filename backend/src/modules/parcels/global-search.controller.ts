import { Controller, Get, Header, HttpException, HttpStatus, Inject, Query, UseGuards, UsePipes } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { parcelValidation } from './parcel-http.js';
import { GlobalSearchDto } from './global-search.dto.js';
import { GlobalSearchRepository } from './global-search.repository.js';
import { SearchLimiter } from './global-search.limiter.js';

/** OD-220: the header search. Authorise, then rate-limit, then read. */
@Controller('search')
@UseGuards(AccessTokenGuard)
@UsePipes(parcelValidation)
export class GlobalSearchController {
  constructor(
    @Inject(GlobalSearchRepository) private readonly search: GlobalSearchRepository,
    @Inject(SearchLimiter) private readonly limiter: SearchLimiter,
  ) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async find(@GetCurrentUser() actor: TokenPayload, @Query() query: GlobalSearchDto) {
    this.search.authorize(actor);
    const limit = this.limiter.consume(actor.sub);
    if (!limit.allowed)
      throw new HttpException(
        { message: 'Too many searches. Try again shortly', retryAfterSeconds: limit.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    return this.search.search(actor, query.q ?? '');
  }
}
