import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { enterCompany } from '../companies/company-access.gate.js';
import type { ParcelRow, ParcelTransaction } from '../parcels/parcel-store.js';
import { ParcelStore, now } from '../parcels/parcel-store.js';
import { custodyHeld, releaseCustodyHold } from '../parcels/custody-hold.js';
import { custodyTrackingInput } from './driver-custody-input.js';
import type {
  CustodyBatchDto,
  CustodyConfirmDto,
  CustodyItemDto,
  CustodyPendingQueryDto,
  CustodyResult,
  CustodySource,
} from './driver-custody.dto.js';
import { databaseConflict, lockActiveDriver } from './driver-parcel.service.js';
import { DriverTasksRepository } from './driver-tasks.repository.js';
import { DriverTasksService } from './driver-tasks.service.js';

/** The statuses a parcel can be received from: the same as start-delivery (DRIVER_API_V1 §4). */
export const RECEIVABLE_STATUSES: readonly ParcelRow['status'][] = [
  'ASSIGNED',
  'FAILED_DELIVERY',
];

export type CustodyItemResult = {
  trackingNumber: string;
  result: CustodyResult;
  /** Null when the parcel is not this driver's or the number is invalid: nothing is revealed. */
  parcelId: string | null;
  revision: number | null;
};

const failure = (trackingNumber: string, result: CustodyResult): CustodyItemResult => ({
  trackingNumber,
  result,
  parcelId: null,
  revision: null,
});

/**
 * OD-229..OD-230: the driver confirms the physical receipt of parcels assigned
 * to them (OD-03: custody moves only on the receiver's confirmation). One
 * transaction under the company lock, like the v1 actions: the persisted
 * identity is re-checked (OD-118: suspended drivers are read-only), every
 * lookup is scoped to this company and this driver's Worker, and each item is
 * decided in order so a repeated number in one batch is ALREADY_CONFIRMED.
 * A confirmation moves custody to DRIVER, keeps the status, bumps the
 * revision and writes one PHYSICAL_RECEIPT_CONFIRMED history row with the
 * driver user, the database instant and the source.
 */
@Injectable()
export class DriverCustodyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ParcelStore) private readonly store: ParcelStore,
    @Inject(DriverTasksRepository)
    private readonly repository: DriverTasksRepository,
    @Inject(DriverTasksService) private readonly reads: DriverTasksService,
  ) {}

  /** A read: suspended drivers may use it (OD-118). */
  async pending(actor: TokenPayload, query: CustodyPendingQueryDto) {
    const { companyId, workerId } = await this.reads.driverOf(actor);
    const { rows, total } = await this.repository.pendingCustody(
      companyId,
      workerId,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map((row) => ({
        parcelId: row.id,
        trackingNumber: row.trackingNumber,
        status: row.status,
        priority: row.priority,
        recipientName: row.recipientName,
        destinationLocality: row.destinationLocality,
        destinationArea: row.destinationArea,
        pieces: row.pieces,
        revision: row.revision,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One number; anything but a confirmation is an HTTP error with the item's code. */
  async confirmOne(actor: TokenPayload, input: CustodyConfirmDto) {
    const [item] = await this.write(actor, [input], input.source ?? 'MANUAL');
    if (!item) throw new InternalServerErrorException('Operation could not be completed');
    const body = { message: MESSAGES[item.result], code: item.result };
    switch (item.result) {
      case 'CONFIRMED':
      case 'ALREADY_CONFIRMED':
        return item;
      case 'INVALID_NUMBER':
        throw new BadRequestException(body);
      case 'NOT_FOUND_OR_NOT_YOURS':
        throw new NotFoundException(body);
      case 'NOT_READY':
      case 'REVISION_CONFLICT':
        throw new ConflictException(body);
    }
  }

  async confirmBatch(actor: TokenPayload, input: CustodyBatchDto) {
    const results = await this.write(actor, input.items, input.source ?? 'MANUAL');
    return {
      results,
      confirmed: results.filter((item) => item.result === 'CONFIRMED').length,
    };
  }

  private async write(
    actor: TokenPayload,
    items: readonly CustodyItemDto[],
    source: CustodySource,
  ): Promise<CustodyItemResult[]> {
    if (actor.role !== 'DRIVER')
      throw new ForbiddenException({
        message: 'Driver account required',
        code: 'DRIVER_REQUIRED',
      });
    if (!actor.sub || !actor.orgId) throw new UnauthorizedException();
    const companyId = actor.orgId;
    try {
      return await this.prisma.db.transaction(async (tx) => {
        const gate = await enterCompany(this.prisma, tx, companyId, 'inflight', {
          tokenVersion: actor.companyVersion ?? 0,
          audience: 'driver',
        });
        if (!gate.decision.allowed) throw new UnauthorizedException();
        const workerId = await lockActiveDriver(this.prisma, tx, actor, companyId);
        const switchOn = gate.company?.requireCustodyBeforeStart === true;
        const results: CustodyItemResult[] = [];
        for (const item of items)
          results.push(await this.decide(tx, actor, companyId, workerId, item, source, switchOn));
        return results;
      });
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      if (databaseConflict(error))
        throw new ConflictException({
          message: 'Record changed. Reload before retrying',
          code: 'REVISION_CONFLICT',
        });
      // Database diagnostics may contain recipient data and query values.
      throw new InternalServerErrorException('Operation could not be completed', {
        cause: error,
      });
    }
  }

  private async decide(
    tx: ParcelTransaction,
    actor: TokenPayload,
    companyId: string,
    workerId: string,
    item: CustodyItemDto,
    source: CustodySource,
    switchOn: boolean,
  ): Promise<CustodyItemResult> {
    const typed = item.trackingNumber.trim();
    const input = custodyTrackingInput(typed);
    if (!input) return failure(typed, 'INVALID_NUMBER');
    const id = await this.repository.custodyParcelId(tx, companyId, workerId, input);
    const parcel = id
      ? await tx.orm.public.Shipment.where({ id, companyId, workerId }).first()
      : null;
    if (!parcel) return failure(typed, 'NOT_FOUND_OR_NOT_YOURS');
    const found = {
      trackingNumber: parcel.trackingNumber ?? typed,
      parcelId: parcel.id,
      revision: parcel.revision,
    };
    // Checked before the revision, so a retry of a confirmation that won replays.
    // OD-234: a staff move under the switch is held until this confirmation.
    const held = switchOn && (await custodyHeld(tx.orm.public, parcel));
    if (parcel.custody === 'DRIVER' && !held) return { ...found, result: 'ALREADY_CONFIRMED' };
    if (!RECEIVABLE_STATUSES.includes(parcel.status)) return { ...found, result: 'NOT_READY' };
    if (item.revision !== undefined && item.revision !== parcel.revision)
      return { ...found, result: 'REVISION_CONFLICT' };
    const updated = await tx.orm.public.Shipment.where({
      id: parcel.id,
      companyId,
      revision: parcel.revision,
    }).update({
      custody: 'DRIVER',
      revision: parcel.revision + 1,
      locationLabel: 'Assigned driver custody',
      locationSource: 'OPERATIONAL_EVENT',
      locationUpdatedAt: now(),
      responsibleActorId: actor.sub,
    });
    if (!updated) return { ...found, result: 'REVISION_CONFLICT' };
    if (held) await releaseCustodyHold(tx, parcel);
    await this.store.event(
      tx,
      updated,
      actor,
      'PHYSICAL_RECEIPT_CONFIRMED',
      undefined,
      undefined,
      undefined,
      source,
    );
    return { ...found, revision: updated.revision, result: 'CONFIRMED' };
  }
}

const MESSAGES: Record<CustodyResult, string> = {
  CONFIRMED: 'Receipt confirmed',
  ALREADY_CONFIRMED: 'Receipt already confirmed',
  NOT_FOUND_OR_NOT_YOURS: 'No parcel with this number is waiting for you',
  INVALID_NUMBER: 'This tracking number is not valid',
  NOT_READY: 'This parcel cannot be received in its current status',
  REVISION_CONFLICT: 'Record changed. Reload before retrying',
};
