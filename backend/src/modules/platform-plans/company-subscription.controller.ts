import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  CompanyBody as AllowedBody,
  CompanyBodyGuard as AllowedBodyGuard,
} from '../companies/company-body.guard.js';
import {
  AssignPlanDto,
  LimitExceptionDto,
  RecordPaymentDto,
  RevisionDto,
  VoidPaymentDto,
} from './company-subscription.dto.js';
import { CompanySubscriptionRepository } from './company-subscription.repository.js';

/** OD-17/OD-18/OD-62..OD-68: a company's platform subscription; every endpoint requires a SUPER_ADMIN (OD-55). */
@Controller('platform/companies/:companyId/subscription')
// The body guard rejects unknown fields (for example startsOn, OD-65) before validation.
@UseGuards(AccessTokenGuard, AllowedBodyGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class CompanySubscriptionController {
  constructor(
    @Inject(CompanySubscriptionRepository)
    private readonly subscriptions: CompanySubscriptionRepository,
  ) {}
  @Get() @Header('Cache-Control', 'private, no-store') read(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    return this.subscriptions.read(actor, companyId);
  }
  @Post('assignments')
  @AllowedBody('planId', 'endsOn', 'reason', 'expectedSequence')
  @Header('Cache-Control', 'no-store')
  assign(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() input: AssignPlanDto,
  ) {
    return this.subscriptions.assign(actor, companyId, input);
  }
  @Post('exceptions')
  @AllowedBody('limitKey', 'value', 'reason', 'endsOn')
  @Header('Cache-Control', 'no-store')
  addException(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() input: LimitExceptionDto,
  ) {
    return this.subscriptions.addException(actor, companyId, input);
  }
  @Post('exceptions/:exceptionId/remove')
  @AllowedBody('revision')
  @Header('Cache-Control', 'no-store')
  removeException(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('exceptionId', new ParseUUIDPipe()) exceptionId: string,
    @Body() input: RevisionDto,
  ) {
    return this.subscriptions.removeException(actor, companyId, exceptionId, input.revision);
  }
  @Post('payments')
  @AllowedBody('periodFrom', 'periodTo', 'amount', 'currency', 'note')
  @Header('Cache-Control', 'no-store')
  recordPayment(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() input: RecordPaymentDto,
  ) {
    return this.subscriptions.recordPayment(actor, companyId, input);
  }
  @Post('payments/:paymentId/void')
  @AllowedBody('revision', 'reason')
  @Header('Cache-Control', 'no-store')
  voidPayment(
    @GetCurrentUser() actor: TokenPayload,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() input: VoidPaymentDto,
  ) {
    return this.subscriptions.voidPayment(actor, companyId, paymentId, input.revision, input.reason);
  }
}
