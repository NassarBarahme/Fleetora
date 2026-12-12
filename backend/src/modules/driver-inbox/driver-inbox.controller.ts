import { Body, Controller, Get, Header, HttpCode, Inject, Post, Query, UseGuards } from '@nestjs/common';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { InboxPageDto, MarkReadDto } from './driver-inbox.dto.js';
import { DriverInboxService } from './driver-inbox.service.js';

/** OD-247: the driver's notification inbox (own entries only). */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver/notifications')
export class DriverInboxController {
  constructor(@Inject(DriverInboxService) private readonly inbox: DriverInboxService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@GetCurrentUser() actor: TokenPayload, @Query() query: InboxPageDto) {
    return this.inbox.list(actor, query.cursor);
  }

  @Get('unread-count')
  @Header('Cache-Control', 'private, no-store')
  unread(@GetCurrentUser() actor: TokenPayload) {
    return this.inbox.unreadCount(actor);
  }

  @Post('read')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  read(@GetCurrentUser() actor: TokenPayload, @Body() input: MarkReadDto) {
    return this.inbox.markRead(actor, input);
  }
}
