import {
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { documentUploadInterceptor, type UploadedDocument } from '../files/document-upload.interceptor.js';
import { LICENSE_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import { DriverDocumentQueryDto } from './dto/driver-identity-input.dto.js';
import { DriverStaffIdentityService, type StaffDocumentKind } from './driver-staff-identity.service.js';

/** OD-240..OD-242: staff identity actions on one driver (COMPANY_ADMIN and OPERATIONS). */
@ApiTags('drivers')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@Controller('drivers')
export class DriverStaffIdentityController {
  constructor(
    @Inject(DriverStaffIdentityService) private readonly identity: DriverStaffIdentityService,
  ) {}

  private context(actor: TokenPayload, expected: string | undefined) {
    if (!expected || expected !== actor.orgId)
      throw new ForbiddenException('Session context changed');
  }

  /** OD-241: upload a license photo first; reference its fileId in identity on create or edit. */
  @Post('documents')
  @UseInterceptors(documentUploadInterceptor(LICENSE_PHOTO_LIMITS.maxBytes))
  uploadDocument(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: DriverDocumentQueryDto,
    @UploadedFile() file: UploadedDocument | undefined,
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.identity.upload(actor, query.purpose, file);
  }

  /** OD-241: the decrypted photo, never cached, audited. */
  @Get(':id/documents/:kind')
  async document(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('kind', new ParseEnumPipe(['LICENSE_FRONT', 'LICENSE_BACK', 'PROFILE_PHOTO'])) kind: StaffDocumentKind,
    @Headers('x-fleetora-company-context') expected: string | undefined,
    @Res() response: Response,
  ) {
    this.context(actor, expected);
    const bytes = await this.identity.document(actor, id, kind);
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

  @Delete(':id/documents/:kind')
  deleteDocument(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('kind', new ParseEnumPipe(['LICENSE_FRONT', 'LICENSE_BACK'])) kind: 'LICENSE_FRONT' | 'LICENSE_BACK',
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.identity.deleteDocument(actor, id, kind);
  }

  /** OD-240: the full national ID, audited. */
  @Post(':id/national-id/reveal')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  reveal(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.identity.reveal(actor, id);
  }

  /** OD-242: a one-time temporary password, shown once; the driver must change it. */
  @Post(':id/password-reset')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  resetPassword(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-fleetora-company-context') expected: string | undefined,
  ) {
    this.context(actor, expected);
    return this.identity.resetPassword(actor, id);
  }

}
