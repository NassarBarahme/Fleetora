import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  type PipeTransform,
  Post,
  Put,
  Query,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { parcelValidation } from '../parcels/parcel-http.js';
import {
  AssignMerchantPlanDto,
  PlanEditDto,
  PlanInputDto,
  PricingPageDto,
  PricingPreviewDto,
  TariffInputDto,
  ZoneEditDto,
  ZoneInputDto,
  ZoneLocalityDto,
  DefaultPlanDto,
  MerchantVersionEditDto,
  MerchantVersionInputDto,
  PlanVersionProposalDto,
  VersionRevisionDto,
} from './merchant-pricing.dto.js';
import { MerchantPricingService } from './merchant-pricing.service.js';

/** OD-105 locality ids are lowercase slugs; anything else is a 400. */
class ParseLocalityIdPipe implements PipeTransform<string, string> {
  transform(value: string) {
    if (typeof value !== 'string' || value.length > 80 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value))
      throw new BadRequestException('Invalid locality id');
    return value;
  }
}

@ApiTags('merchant-pricing')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@UsePipes(parcelValidation)
@Controller('merchant-pricing')
export class MerchantPricingController {
  constructor(
    @Inject(MerchantPricingService)
    private readonly pricing: MerchantPricingService,
  ) {}
  @Get('zones') @Header('Cache-Control', 'private, no-store') zones(
    @GetCurrentUser() actor: TokenPayload,
    @Query() q: PricingPageDto,
  ) {
    return this.pricing.zones(actor, q);
  }
  @Post('zones') createZone(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: ZoneInputDto,
  ) {
    return this.pricing.saveZone(actor, input);
  }
  @Patch('zones/:id') updateZone(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ZoneEditDto,
  ) {
    return this.pricing.saveZone(actor, input, id);
  }
  @Post('zones/:id/localities') linkLocality(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ZoneLocalityDto,
  ) {
    return this.pricing.linkLocality(actor, id, input.localityId);
  }
  @Delete('zones/:id/localities/:localityId') unlinkLocality(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('localityId', new ParseLocalityIdPipe()) localityId: string,
  ) {
    return this.pricing.unlinkLocality(actor, id, localityId);
  }
  @Get('plans') @Header('Cache-Control', 'private, no-store') plans(
    @GetCurrentUser() actor: TokenPayload,
    @Query() q: PricingPageDto,
  ) {
    return this.pricing.plans(actor, q);
  }
  @Get('plans/:id') @Header('Cache-Control', 'private, no-store') plan(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.pricing.planDetails(actor, id);
  }
  @Post('plans') createPlan(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: PlanInputDto,
  ) {
    return this.pricing.savePlan(actor, input);
  }
  @Patch('plans/:id') updatePlan(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: PlanEditDto,
  ) {
    return this.pricing.savePlan(actor, input, id);
  }
  @Put('plans/:id/tariffs/:zoneId') tariff(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('zoneId', new ParseUUIDPipe()) zoneId: string,
    @Body() input: TariffInputDto,
  ) {
    return this.pricing.saveTariff(actor, id, zoneId, input);
  }
  @Put('merchants/:id/plan') assignment(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: AssignMerchantPlanDto,
  ) {
    return this.pricing.assignPlan(actor, id, input);
  }
  // Phase 4 PR-3: merchant pricing versions (OD-100, OD-101, OD-104, OD-108).
  @Get('merchants/:id/pricing-versions') @Header('Cache-Control', 'private, no-store') merchantVersions(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.pricing.merchantVersions(actor, id);
  }
  @Post('merchants/:id/pricing-versions') createVersion(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: MerchantVersionInputDto,
  ) {
    return this.pricing.createVersion(actor, id, input);
  }
  @Patch('pricing-versions/:id') editVersion(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: MerchantVersionEditDto,
  ) {
    return this.pricing.editVersion(actor, id, input);
  }
  @Post('pricing-versions/:id/submit') submitVersion(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: VersionRevisionDto,
  ) {
    return this.pricing.submitVersion(actor, id, input);
  }
  @Post('pricing-versions/:id/withdraw') withdrawVersion(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: VersionRevisionDto,
  ) {
    return this.pricing.withdrawVersion(actor, id, input);
  }
  @Get('plans/:id/versions') @Header('Cache-Control', 'private, no-store') planVersions(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.pricing.planVersions(actor, id);
  }
  @Post('plans/:id/proposals') proposePlanVersion(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: PlanVersionProposalDto,
  ) {
    return this.pricing.proposePlanVersion(actor, id, input);
  }
  @Put('plans/:id/default') setDefaultPlan(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: DefaultPlanDto,
  ) {
    return this.pricing.setDefaultPlan(actor, id, input);
  }
  @Post('preview') @Header('Cache-Control', 'private, no-store') preview(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: PricingPreviewDto,
  ) {
    return this.pricing.preview(actor, input);
  }
}
