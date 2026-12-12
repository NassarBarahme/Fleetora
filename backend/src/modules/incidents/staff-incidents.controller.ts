import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { IncidentNoteDto, IncidentStatusDto, StaffIncidentListDto } from './incident.dto.js';
import { IncidentsService } from './incidents.service.js';

/**
 * OD-245: incident review for COMPANY_ADMIN and OPERATIONS
 * (`manageIncidents`); ACCOUNTANT and WAREHOUSE get 403, drivers 403
 * (driver tokens reach only driver endpoints). Writes carry the company
 * context header like the other staff writes.
 */
@UseGuards(AccessTokenGuard)
@Controller('incidents')
export class StaffIncidentsController {
  constructor(@Inject(IncidentsService) private readonly incidents: IncidentsService) {}

  private context(actor: TokenPayload, expected: string | undefined) {
    if (!expected || expected !== actor.orgId) throw new ForbiddenException('Session context changed');
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@GetCurrentUser() actor: TokenPayload, @Query() query: StaffIncidentListDto) {
    return this.incidents.staffList(actor, query);
  }

  @Get('counts')
  @Header('Cache-Control', 'private, no-store')
  counts(@GetCurrentUser() actor: TokenPayload) {
    return this.incidents.staffCounts(actor);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@GetCurrentUser() actor: TokenPayload, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.incidents.staffGet(actor, id);
  }

  /** The decrypted photo, never cached, audited. */
  @Get(':id/photos/:photoId')
  async photo(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
    @Res() response: Response,
  ) {
    const bytes = await this.incidents.staffPhoto(actor, id, photoId);
    response
      .status(200)
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'inline',
      })
      .send(bytes);
  }

  @Post(':id/status')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  status(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: IncidentStatusDto,
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.incidents.changeStatus(actor, id, input);
  }

  @Post(':id/notes')
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  note(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: IncidentNoteDto,
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.incidents.addNote(actor, id, input.body);
  }
}
