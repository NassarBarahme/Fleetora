import { ConfigService } from '@nestjs/config';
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
import { collectionTotal } from '../parcels/parcel-domain.js';
import { ParcelOperationsRepository } from '../parcels/parcel-operations.repository.js';
import {
  ParcelStore,
  type ParcelRow,
  type ParcelTransaction,
} from '../parcels/parcel-store.js';
import { recordCodCollection } from '../parcels/cod-collection.js';
import { custodyHeld } from '../parcels/custody-hold.js';
import { ProofsService } from '../proofs/proofs.service.js';
import {
  assertCollectible,
  deliveryPayloadHash,
  replays,
  type Idempotency,
} from '../parcels/cod-delivery.js';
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

/** OD-147: driver COD delivery is off unless the server says exactly "true". */
const COD_FLAG = 'DRIVER_COD_DELIVERY_ENABLED';

const codRequired = () =>
  new ConflictException({
    message:
      'This parcel has an amount to collect; it cannot be delivered in this version',
    code: 'COD_REQUIRED',
  });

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
    @Inject(ParcelStore) private readonly store: ParcelStore,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ProofsService) private readonly proofs: ProofsService,
  ) {}

  /** Read per request, so the flag never needs a code change (OD-147). */
  private codEnabled() {
    return this.config.get<string>(COD_FLAG) === 'true';
  }

  /** OD-116 (interim): the driver's tap is the receipt confirmation; custody DRIVER. */
  startDelivery(
    actor: TokenPayload,
    id: string,
    input: DriverStartDeliveryDto,
  ) {
    return this.act(actor, id, input.revision, 'start-delivery', (tx, parcel) =>
      this.operations.change(tx, actor, parcel, 'OUT_FOR_DELIVERY'),
    );
  }

  /**
   * OD-117 with nothing to collect. With an amount to collect (OD-144..OD-147):
   * flag off, or any of amount / currency / idempotencyKey missing, stays 409
   * COD_REQUIRED (the v1 app keeps working); otherwise the delivery and the
   * CASH collection are one write, replayed by the idempotency key.
   */
  delivered(actor: TokenPayload, id: string, input: DriverDeliveredDto) {
    const cod = this.codEnabled();
    const note = input.note || undefined;
    const idempotency: Idempotency | undefined =
      cod && input.idempotencyKey
        ? {
            key: input.idempotencyKey,
            payloadHash: deliveryPayloadHash(
              'DRIVER_DELIVERED',
              actor.sub,
              id,
              {
                revision: input.revision,
                note: note ?? null,
                amount: input.amount ?? null,
                currency: input.currency ?? null,
                // OD-235: only when sent, so earlier requests keep their hash.
                ...(input.recipientName !== undefined ? { recipientName: input.recipientName } : {}),
                ...(input.proofId !== undefined ? { proofId: input.proofId } : {}),
              },
            ),
          }
        : undefined;
    return this.act(
      actor,
      id,
      input.revision,
      'delivered',
      async (tx, parcel) => {
        const total = collectionTotal(
          parcel.codMinor,
          parcel.deliveryFeeMinor,
          parcel.serviceFeeMinor,
          parcel.feePayer,
          parcel.pricingMode,
        );
        const proofInput = { recipientName: input.recipientName, proofId: input.proofId };
        if (total === 0n) {
          if (cod && input.amount !== undefined)
            throw new BadRequestException('This parcel has nothing to collect');
          // OD-235: null for policy NONE or the flag off (today's behavior).
          const proof = await this.proofs.deliveryProof(tx, actor.sub, parcel, proofInput);
          await this.operations.recordAttempt(
            tx,
            actor,
            parcel,
            'DELIVERED',
            undefined,
            note,
          );
          if (proof) await this.proofs.attachDeliveryProof(tx, actor.sub, parcel, proof);
          return undefined;
        }
        if (
          !cod ||
          input.amount === undefined ||
          input.currency === undefined ||
          !idempotency
        )
          throw codRequired();
        // The COD rules come first (OD-145..OD-147), then the proof.
        const proof = await this.proofs.deliveryProof(tx, actor.sub, parcel, proofInput);
        const collection = await this.deliverWithCollection(tx, actor, parcel, total, {
          amount: input.amount,
          currency: input.currency,
          note,
        });
        if (proof) await this.proofs.attachDeliveryProof(tx, actor.sub, parcel, proof);
        return collection;
      },
      idempotency,
    );
  }

  /**
   * OD-13 merchant ACTIVE, OD-02 currency, the exact amount (409 AMOUNT_MISMATCH
   * with the amount to collect), no collection yet (409 COLLECTION_EXISTS); then
   * the existing recordAttempt(DELIVERED) and recordCodCollection() (OD-149).
   * The collection's driver is the parcel's Worker, recorded by the driver user.
   */
  private async deliverWithCollection(
    tx: ParcelTransaction,
    actor: TokenPayload,
    parcel: ParcelRow,
    total: bigint,
    input: { amount: string; currency: string; note?: string },
  ) {
    const companyId = parcel.companyId;
    if (!parcel.merchantId)
      throw new NotFoundException({
        message: 'Parcel not found',
        code: 'PARCEL_NOT_FOUND',
      });
    await assertCollectible(tx, parcel, total, input);
    await this.operations.recordAttempt(
      tx,
      actor,
      parcel,
      'DELIVERED',
      undefined,
      input.note,
    );
    const delivered = await tx.orm.public.Shipment.where({
      id: parcel.id,
      companyId,
    }).first();
    if (!delivered)
      throw new NotFoundException({
        message: 'Parcel not found',
        code: 'PARCEL_NOT_FOUND',
      });
    return recordCodCollection(this.store, tx, companyId, delivered, actor, {
      amount: input.amount,
      method: 'CASH',
      notes: input.note,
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
    idempotency?: Idempotency,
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
        const gate = await enterCompany(
          this.prisma,
          tx,
          companyId,
          'inflight',
          {
            tokenVersion: actor.companyVersion ?? 0,
            audience: 'driver',
          },
        );
        if (!gate.decision.allowed) throw new UnauthorizedException();
        const workerId = await lockActiveDriver(this.prisma, tx, actor, companyId);
        // OD-144: the key is checked before the revision, so a retry of a
        // write that succeeded replays it instead of conflicting.
        if (idempotency && (await replays(tx, companyId, idempotency))) return;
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
        // OD-232: with the company switch on, start-delivery needs the custody the
        // driver confirmed (or an admin override); off keeps OD-116 exactly.
        // OD-234: a staff move to the driver under the switch is not enough.
        if (
          action === 'start-delivery' &&
          gate.company?.requireCustodyBeforeStart &&
          (parcel.custody !== 'DRIVER' ||
            (await custodyHeld(tx.orm.public, parcel)))
        )
          throw new ConflictException({
            message: 'Confirm receipt of this parcel before starting delivery',
            code: 'CUSTODY_REQUIRED',
          });
        const resultId = await perform(tx, parcel);
        if (idempotency && typeof resultId === 'string')
          await tx.orm.public.MonetaryRequest.create({
            companyId,
            key: idempotency.key,
            payloadHash: idempotency.payloadHash,
            resultId,
          });
      });
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      // Backstop for the unique (companyId, key) index: the same request that
      // won meanwhile is a replay; anything else is a conflict.
      if (
        databaseConflict(error) &&
        idempotency &&
        (await this.prisma.db.transaction((tx) =>
          replays(tx, companyId, idempotency),
        ))
      )
        return this.reads.parcel(actor, id);
      if (databaseConflict(error))
        throw new ConflictException({
          message: 'Record changed. Reload before retrying',
          code: 'REVISION_CONFLICT',
        });
      // Database diagnostics may contain recipient data and query values.
      throw new InternalServerErrorException(
        'Operation could not be completed',
        {
          cause: error,
        },
      );
    }
    return this.reads.parcel(actor, id);
  }
}

/**
 * Re-reads the persisted identity under its row lock: an active DRIVER user of
 * this company on the current session, with its driver account and Worker.
 * Offboarded is fully denied; suspended is read-only (OD-118).
 * Shared by every driver write (v1 actions, custody confirmation).
 */
export async function lockActiveDriver(
  prisma: PrismaService,
  tx: ParcelTransaction,
  actor: TokenPayload,
  companyId: string,
) {
  await tx.execute(
    prisma.db.raw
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

export function databaseConflict(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  return (
    ('code' in error && DB_CONFLICTS.includes(String(error.code))) ||
    ('sqlState' in error && DB_CONFLICTS.includes(String(error.sqlState)))
  );
}
