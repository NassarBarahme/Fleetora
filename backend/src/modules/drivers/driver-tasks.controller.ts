import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { DriverTasksQueryDto } from './driver-tasks.dto.js';
import { DriverTasksService } from './driver-tasks.service.js';

/** Driver API v1 PR-2: the signed-in driver's tasks and parcels (DRIVER_API_V1 §3.2). */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver')
export class DriverTasksController {
  constructor(
    @Inject(DriverTasksService) private readonly service: DriverTasksService,
  ) {}

  @Get('tasks')
  @Header('Cache-Control', 'private, no-store')
  tasks(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: DriverTasksQueryDto,
  ) {
    return this.service.tasks(actor, query);
  }

  @Get('parcels/:id')
  @Header('Cache-Control', 'private, no-store')
  parcel(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.parcel(actor, id);
  }
}
