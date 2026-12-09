import { Controller, Get, Header, Inject, Query, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { AuditActorsDto, AuditExportDto, AuditPageDto, AllowedAuditQuery, AUDIT_FILTER_KEYS } from './platform-audit.dto.js';
import { PlatformAuditRepository } from './platform-audit.repository.js';

/** BR-053 / OD-80: read-only platform audit log, SUPER_ADMIN only (OD-55). GET routes only, by design. */
@Controller('platform/audit')
@UseGuards(AccessTokenGuard)
export class PlatformAuditController {
  constructor(@Inject(PlatformAuditRepository) private readonly audit: PlatformAuditRepository) {}
  @Get() @UseGuards(new AllowedAuditQuery([...AUDIT_FILTER_KEYS, 'page', 'pageSize'])) @Header('Cache-Control', 'private, no-store') list(@GetCurrentUser() actor: TokenPayload, @Query() query: AuditPageDto) {
    return this.audit.list(actor, query);
  }
  @Get('export') @UseGuards(new AllowedAuditQuery(AUDIT_FILTER_KEYS)) @Header('Cache-Control', 'private, no-store') export(@GetCurrentUser() actor: TokenPayload, @Query() query: AuditExportDto) {
    return this.audit.export(actor, query);
  }
  @Get('actors') @UseGuards(new AllowedAuditQuery(['id', 'search'])) @Header('Cache-Control', 'private, no-store') actors(@GetCurrentUser() actor: TokenPayload, @Query() query: AuditActorsDto) {
    return this.audit.actors(actor, query);
  }
}
