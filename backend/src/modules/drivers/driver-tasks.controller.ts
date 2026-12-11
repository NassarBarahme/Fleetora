import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Headers,
} from '@nestjs/common';
import { DriverEndpoint } from '../auth/decorators/driver-endpoint.decorator.js';
import { GetCurrentUser } from '../auth/decorators/get-current-user.decorator.js';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  DriverDaySummaryQueryDto,
  DriverHistoryQueryDto,
  DriverTasksQueryDto,
} from './driver-tasks.dto.js';
import { DriverTasksService } from './driver-tasks.service.js';
import {
  DriverDeliveredDto,
  DriverFailedDto,
  DriverStartDeliveryDto,
} from './driver-parcel.dto.js';
import { DriverParcelService } from './driver-parcel.service.js';
import {
  CustodyBatchDto,
  CustodyConfirmDto,
  CustodyPendingQueryDto,
} from './driver-custody.dto.js';
import { DriverCustodyService } from './driver-custody.service.js';
import { DriverProofService } from './driver-proof.service.js';
import { ProofUploadInterceptor, type UploadedProof } from '../proofs/proof-upload.interceptor.js';

/**
 * Driver API v1: the signed-in driver's tasks and parcels (PR-2, DRIVER_API_V1
 * §3.2) and the delivery actions on them (PR-3, §3.3).
 */
@DriverEndpoint()
@UseGuards(AccessTokenGuard)
@Controller('driver')
export class DriverTasksController {
  constructor(
    @Inject(DriverTasksService) private readonly service: DriverTasksService,
    @Inject(DriverParcelService) private readonly actions: DriverParcelService,
    @Inject(DriverCustodyService) private readonly custody: DriverCustodyService,
    @Inject(DriverProofService) private readonly proofs: DriverProofService,
  ) {}

  /** OD-235: one delivery photo (multipart field "photo", JPEG, at most 1.5 MB). */
  @Post('parcels/:id/proof')
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(ProofUploadInterceptor)
  uploadProof(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: UploadedProof | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    return this.proofs.upload(actor, id, file, idempotencyKey);
  }

  /** v1.1 custody (OD-230): parcels waiting for this driver's receipt confirmation. */
  @Get('custody/pending')
  @Header('Cache-Control', 'private, no-store')
  pendingCustody(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: CustodyPendingQueryDto,
  ) {
    return this.custody.pending(actor, query);
  }

  /** v1.1 custody (OD-230): confirm receipt of one parcel by its tracking number. */
  @Post('custody/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  confirmCustody(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: CustodyConfirmDto,
  ) {
    return this.custody.confirmOne(actor, input);
  }

  /** v1.1 custody (OD-230): up to 25 numbers, one result per item. */
  @Post('custody/confirm-batch')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  confirmCustodyBatch(
    @GetCurrentUser() actor: TokenPayload,
    @Body() input: CustodyBatchDto,
  ) {
    return this.custody.confirmBatch(actor, input);
  }

  @Get('tasks')
  @Header('Cache-Control', 'private, no-store')
  tasks(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: DriverTasksQueryDto,
  ) {
    return this.service.tasks(actor, query);
  }

  /** v1.1: this driver's recorded outcomes (DRIVER_API_V1 §9.1). */
  @Get('tasks/history')
  @Header('Cache-Control', 'private, no-store')
  history(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: DriverHistoryQueryDto,
  ) {
    return this.service.history(actor, query);
  }

  /** v1.1: this driver's day (DRIVER_API_V1 §9.3). */
  @Get('summary/day')
  @Header('Cache-Control', 'private, no-store')
  daySummary(
    @GetCurrentUser() actor: TokenPayload,
    @Query() query: DriverDaySummaryQueryDto,
  ) {
    return this.service.daySummary(actor, query);
  }

  @Get('parcels/:id')
  @Header('Cache-Control', 'private, no-store')
  parcel(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.parcel(actor, id);
  }

  @Post('parcels/:id/start-delivery')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  startDelivery(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: DriverStartDeliveryDto,
  ) {
    return this.actions.startDelivery(actor, id, input);
  }

  @Post('parcels/:id/delivered')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  delivered(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: DriverDeliveredDto,
  ) {
    return this.actions.delivered(actor, id, input);
  }

  @Post('parcels/:id/failed')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  failed(
    @GetCurrentUser() actor: TokenPayload,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() input: DriverFailedDto,
  ) {
    return this.actions.failed(actor, id, input);
  }
}
