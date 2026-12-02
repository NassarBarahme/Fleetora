import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  CreatePlatformPlanDto,
  PlatformPlanListDto,
  PlatformPlanRevisionDto,
  PlatformPlanVersionDto,
} from './platform-plans.dto.js';
import { planFields } from './platform-plan-policy.js';
import {
  CompanyBody as AllowedBody,
  CompanyBodyGuard as AllowedBodyGuard,
} from '../companies/company-body.guard.js';
import { PlatformPlansRepository } from './platform-plans.repository.js';

const FIELDS = [
  'nameAr',
  'nameEn',
  'descriptionAr',
  'descriptionEn',
  'maxDrivers',
  'maxStaffUsers',
  'maxMerchants',
  'maxParcelsPerMonth',
];

/** OD-17/OD-60 platform plan catalogue; every endpoint requires a SUPER_ADMIN (OD-55). */
@Controller('platform/plans')
// The global pipe strips unknown fields; the body guard rejects them first (status, systemKey, ...).
@UseGuards(AccessTokenGuard, AllowedBodyGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class PlatformPlansController {
  constructor(
    @Inject(PlatformPlansRepository)
    private readonly plans: PlatformPlansRepository,
  ) {}
  @Get() @Header('Cache-Control', 'private, no-store') list(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: PlatformPlanListDto,
  ) {
    return this.plans.list(actor, query.status, query.search);
  }
  @Get(':id') @Header('Cache-Control', 'private, no-store') details(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.plans.details(actor, id);
  }
  @Post()
  @AllowedBody(...FIELDS)
  @Header('Cache-Control', 'no-store')
  create(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: CreatePlatformPlanDto,
  ) {
    return this.plans.create(actor, planFields(input));
  }
  @Post(':id/versions')
  @AllowedBody(...FIELDS, 'revision')
  @Header('Cache-Control', 'no-store')
  version(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: PlatformPlanVersionDto,
  ) {
    return this.plans.addVersion(actor, id, input.revision, planFields(input));
  }
  @Post(':id/archive')
  @AllowedBody('revision')
  @Header('Cache-Control', 'no-store')
  archive(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: PlatformPlanRevisionDto,
  ) {
    return this.plans.archive(actor, id, input.revision);
  }
}
