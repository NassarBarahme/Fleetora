import {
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
import { collectionTotal } from '../parcels/parcel-domain.js';
import { ParcelOperationsRepository } from '../parcels/parcel-operations.repository.js';
import type { ParcelRow, ParcelTransaction } from '../parcels/parcel-store.js';
import { DriverTasksService } from './driver-tasks.service.js';
import type {
  DriverDeliveredDto,
  DriverFailedDto,
  DriverStartDeliveryDto,
} from './driver-parcel.dto.js';

/** DRIVER_API_V1 §4: the statuses each driver action may start from. */
type DriverAction = 'start-delivery' | 'delivered' | 'failed';
const FROM: Record<DriverAction, readonly ParcelRow['status'][]> = {
  'start-delivery': ['ASSIGNED', 'FAILED_DELIVERY'],
  delivered: ['OUT_FOR_DELIVERY'],
  failed: ['OUT_FOR_DELIVERY'],
};

/** Unique, serialization and deadlock failures: the record changed underneath. */
const DB_CONFLICTS = ['23505', 'P2002', '40001', '40P01'];

/**
 * Driver API v1 PR-3 actions (DRIVER_API_V1 §3.3, §4; OD-116, OD-117, OD-118,
 * OD-120). Each action is one transaction under the company lock: the persisted
 * user, driver account and Worker are re-checked, the parcel must be assigned to
 * this Worker, and the existing change()/recordAttempt() perform the transition
 * so state rules, custody, history and ledger stay in one place. The driver
 * user is the history actor.
 */
@Injectable()
export class DriverParcelService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ParcelOperationsRepository)
    private readonly operations: ParcelOperationsRepository,
    @Inject(DriverTasksService) private readonly reads: DriverTasksService,
  ) {}

  /** OD-116 (interim): the driver's tap is the receipt confirmation; custody DRIVER. */
  startDelivery(actor: TokenPayload, id: string, input: DriverStartDeliveryDto) {
    return this.act(actor, id, input.revision, 'start-delivery', (tx, parcel) =>
      this.operations.change(tx, actor, parcel, 'OUT_FOR_DELIVERY'),
    );
  }

  /** OD-117: only when nothing is collected; otherwise 409 COD_REQUIRED. */
  delivered(actor: TokenPayload, id: string, input: DriverDeliveredDto) {
    return this.act(actor, id, input.revision, 'delivered', (tx, parcel) => {
      const total = collectionTotal(
        parcel.codMinor,
        parcel.deliveryFeeMinor,
        parcel.serviceFeeMinor,
        parcel.feePayer,
        parcel.pricingMode,
      );
      if (total > 0n)
        throw new ConflictException({
          message: 'This parcel has an amount to collect; it cannot be delivered in this version',
          code: 'COD_REQUIRED',
        });
      return this.operations.recordAttempt(
        tx,
        actor,
        parcel,
        'DELIVERED',
        undefined,
        input.note || undefined,
      );
    });
  }

  /** OD-120 reason in ParcelAttempt.reason; no fee (OD-113), no automatic return (BR-022). */
  failed(actor: TokenPayload, id: string, input: DriverFailedDto) {
    return this.act(actor, id, input.revision, 'failed', (tx, parcel) =>
      this.operations.recordAttempt(
        tx,
        actor,
        parcel,
        'FAILED',
        input.reason,
        input.note || undefined,
      ),
    );
  }

  private async act(
    actor: TokenPayload,
    id: string,
    revision: number,
    action: DriverAction,
    perform: (tx: ParcelTransaction, parcel: ParcelRow) => Promise<unknown>,
  ) {
    if (actor.role !== 'DRIVER')
      throw new ForbiddenException({
        message: 'Driver account required',
        code: 'DRIVER_REQUIRED',
      });
    if (!actor.sub || !actor.orgId) throw new UnauthorizedException();
    const companyId = actor.orgId;
    try {
      await this.prisma.db.transaction(async (tx) => {
        // The company lock serializes this write with every other company write,
        // so two actions on one parcel see each other's revision.
        const gate = await enterCompany(this.prisma, tx, companyId, 'inflight', {
          tokenVersion: actor.companyVersion ?? 0,
          audience: 'driver',
        });
        if (!gate.decision.allowed) throw new UnauthorizedException();
        const workerId = await this.activeDriver(tx, actor, companyId);
        const parcel = await tx.orm.public.Shipment.where({
          id,
          companyId,
          workerId,
        }).first();
        if (!parcel)
          throw new NotFoundException({
            message: 'Parcel not found',
            code: 'PARCEL_NOT_FOUND',
          });
        if (parcel.revision !== revision)
          throw new ConflictException({
            message: 'Record changed. Reload before retrying',
            code: 'REVISION_CONFLICT',
          });
        if (!FROM[action].includes(parcel.status))
          throw new ConflictException({
            message: 'This action is not allowed for the parcel status',
            code: 'INVALID_TRANSITION',
          });
        await perform(tx, parcel);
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
    return this.reads.parcel(actor, id);
  }

  /**
   * Re-reads the persisted identity under its row lock: an active DRIVER user of
   * this company on the current session, with its driver account and Worker.
   * Offboarded is fully denied; suspended is read-only (OD-118).
   */
  private async activeDriver(
    tx: ParcelTransaction,
    actor: TokenPayload,
    companyId: string,
  ) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "users" WHERE "id"=${actor.sub} FOR UPDATE`
        .affectedCount()
        .build(),
    );
    const user = await tx.orm.public.User.where({ id: actor.sub })
      .select('role', 'companyId', 'isActive', 'authVersion')
      .first();
    if (
      !user?.isActive ||
      user.role !== 'DRIVER' ||
      user.companyId !== companyId ||
      user.authVersion !== actor.sessionVersion
    )
      throw new UnauthorizedException();
    const account = await tx.orm.public.DriverAccount.where({
      userId: actor.sub,
      companyId,
    })
      .select('workerId')
      .include('worker', (worker) =>
        worker.where({ companyId }).select('id', 'status', 'offboardedAt'),
      )
      .first();
    if (!account?.worker) throw new UnauthorizedException();
    if (account.worker.offboardedAt)
      throw new ForbiddenException({
        message: 'Driver offboarded',
        code: 'DRIVER_OFFBOARDED',
      });
    if (account.worker.status === 'SUSPENDED')
      throw new ForbiddenException({
        message: 'Driver suspended',
        code: 'DRIVER_SUSPENDED',
      });
    return account.worker.id;
  }
}

function databaseConflict(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  return (
    ('code' in error && DB_CONFLICTS.includes(String(error.code))) ||
    ('sqlState' in error && DB_CONFLICTS.includes(String(error.sqlState)))
  );
}
