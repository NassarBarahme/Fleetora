import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { CreateIncidentDto, IncidentPageDto } from './incident.dto.js';
import { IncidentUploadInterceptor, type UploadedIncidentPhoto } from './incident-upload.interceptor.js';
import { IncidentsService } from './incidents.service.js';

/** OD-245: the driver's own incident reports (suspended drivers too, OD-246). */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver/incidents')
export class DriverIncidentsController {
  constructor(@Inject(IncidentsService) private readonly incidents: IncidentsService) {}

  /** Multipart: the text fields and up to 5 JPEG photos in `photos`; an Idempotency-Key header. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(IncidentUploadInterceptor)
  create(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: CreateIncidentDto,
    @UploadedFiles() photos: UploadedIncidentPhoto[] | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    return this.incidents.create(actor, input, photos, idempotencyKey);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@GetCurrentUser() actor: TokenPayload, @Query() query: IncidentPageDto) {
    return this.incidents.driverList(actor, query.cursor);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@GetCurrentUser() actor: TokenPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.incidents.driverGet(actor, id);
  }
}
