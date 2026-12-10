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
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { MerchantRequestsService } from './merchant-requests.service.js';
import {
  MerchantAmendmentDto,
  MerchantCancellationRequestDto,
  MerchantPageDto,
  ReviewMerchantRequestDto,
  RespondPricingVersionDto,
} from './merchant-portal.dto.js';
import { MerchantPricingResponsesService } from './merchant-pricing-versions.service.js';
import { merchantValidation } from './merchant-portal.controller.js';
import { MerchantFinanceService } from './merchant-finance.service.js';
import { RequestCountsRepository } from './request-counts.repository.js';
@UseGuards(AccessTokenGuard)
@UsePipes(merchantValidation)
@Controller('merchant/parcels')
export class MerchantParcelRequestsController {
  constructor(
    @Inject(MerchantRequestsService)
    private readonly requests: MerchantRequestsService,
  ) {}
  @Get(':id/requests') @Header('Cache-Control', 'private, no-store') list(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.merchantList(actor, id);
  }
  @Post(':id/amendment-requests') amendment(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: MerchantAmendmentDto,
  ) {
    return this.requests.create(actor, id, input, 'AMEND');
  }
  @Post(':id/cancellation-requests') cancel(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: MerchantCancellationRequestDto,
  ) {
    return this.requests.create(actor, id, input, 'CANCEL');
  }
}
@UseGuards(AccessTokenGuard)
@UsePipes(merchantValidation)
@Controller('parcel-requests')
export class CompanyParcelRequestsController {
  constructor(
    @Inject(MerchantRequestsService)
    private readonly requests: MerchantRequestsService,
    @Inject(RequestCountsRepository)
    private readonly counts: RequestCountsRepository,
  ) {}
  @Get() @Header('Cache-Control', 'private, no-store') list(
    @GetCurrentUser() actor: TokenPayload,
    @Query() q: MerchantPageDto,
  ) {
    return this.requests.list(actor, q);
  }
  /** OD-220: pending-review totals for the header badge. Declared before `:id`. */
  @Get('counts') @Header('Cache-Control', 'private, no-store') pending(
    @GetCurrentUser() actor: TokenPayload,
  ) {
    return this.counts.counts(actor);
  }
  @Get(':id') @Header('Cache-Control', 'private, no-store') preview(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.preview(actor, id);
  }
  @Post(':id/review') review(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: ReviewMerchantRequestDto,
  ) {
    return this.requests.review(actor, id, input);
  }
}
@UseGuards(AccessTokenGuard)
@UsePipes(merchantValidation)
@Controller('merchant-settlement-requests')
export class CompanySettlementRequestsController {
  constructor(
    @Inject(MerchantFinanceService)
    private readonly finance: MerchantFinanceService,
  ) {}
  @Get() @Header('Cache-Control', 'private, no-store') list(
    @GetCurrentUser() actor: TokenPayload,
    @Query() q: MerchantPageDto,
  ) {
    return this.finance.companyRequests(actor, q);
  }
  @Post(':id/review') review(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.finance.reviewRequest(actor, id);
  }
}

/** Phase 4 PR-3: merchant owner review of company pricing proposals (OD-100, OD-101). */
@UseGuards(AccessTokenGuard)
@UsePipes(merchantValidation)
@Controller('merchant/pricing-versions')
export class MerchantPricingVersionsController {
  constructor(
    @Inject(MerchantPricingResponsesService)
    private readonly responses: MerchantPricingResponsesService,
  ) {}
  @Get() @Header('Cache-Control', 'private, no-store') list(
    @GetCurrentUser() actor: TokenPayload,
  ) {
    return this.responses.list(actor);
  }
  @Post(':id/respond') respond(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: RespondPricingVersionDto,
  ) {
    return this.responses.respond(actor, id, input);
  }
}
