import { withTrackingNumberRetry } from '../../common/tracking-number.js';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  HttpException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { MerchantAccessService } from '../merchant-access/merchant-access.service.js';
import type {
  MerchantContext,
  MerchantPermission,
} from '../merchant-access/merchant-access.types.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import type { ParcelTransaction } from '../parcels/parcel-store.js';
import {
  type CompanyOperation,
  enforcePlanLimit,
  enforceSubscriptionPhase,
  lockCompany,
  readPlanUsage,
} from '../companies/company-access.gate.js';
@Injectable()
export class MerchantPortalStore {
  constructor(
    @Inject(PrismaService) readonly prisma: PrismaService,
    @Inject(MerchantAccessService) readonly access: MerchantAccessService,
  ) {}
  get orm() {
    return this.prisma.db.orm.public;
  }
  async write<T>(
    actor: TokenPayload,
    permission: MerchantPermission | undefined,
    access: CompanyOperation,
    operation: (tx: ParcelTransaction, context: MerchantContext) => Promise<T>,
  ) {
    const initial = await this.access.resolve(actor, permission, undefined, access);
    try {
      return await withTrackingNumberRetry(() => this.prisma.db.transaction(async (tx) => {
        // The company lock serializes with lifecycle changes; resolve() applies
        // the gate decision in its established order and response.
        await lockCompany(this.prisma, tx, initial.companyId);
        const context = await this.access.resolve(actor, permission, tx, access);
        if (
          context.companyId !== initial.companyId ||
          context.merchantId !== initial.merchantId
        )
          throw new ForbiddenException('Merchant context changed');
        // OD-97/OD-98: a READ_ONLY subscription refuses this write with the merchant message.
        await enforceSubscriptionPhase(tx, context.companyId, access, 'merchant');
        return operation(tx, context);
      }));
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (
        error &&
        typeof error === 'object' &&
        (('sqlState' in error &&
          ['23505', '23503', '40001', '40P01'].includes(
            String(error.sqlState),
          )) ||
          ('code' in error &&
            ['23505', '23503', '40001', '40P01'].includes(String(error.code))))
      )
        throw new ConflictException(
          'Operation conflicts with another request; reload before retrying',
        );
      throw new InternalServerErrorException(
        'Operation could not be completed',
        { cause: error },
      );
    }
  }
  /**
   * OD-87/OD-91: the company's parcels-per-month limit for `quantity` new parcels,
   * with the merchant-facing message (no plan numbers). Call it inside `write`
   * (company lock held) and inside the idempotent effect, so a replay of a create
   * that already succeeded still returns its original result at the limit.
   */
  parcelLimit(tx: ParcelTransaction, context: MerchantContext, quantity = 1) {
    return enforcePlanLimit(this.prisma, tx, context.companyId, 'maxParcelsPerMonth', {
      quantity,
      audience: 'merchant',
    });
  }
  /** OD-89: free parcel seats this month, or null when unlimited. Company lock must be held. */
  async parcelSeats(tx: ParcelTransaction, context: MerchantContext): Promise<number | null> {
    const usage = await readPlanUsage(this.prisma, tx, context.companyId, 'maxParcelsPerMonth');
    return usage ? Math.max(0, usage.max - usage.used) : null;
  }
  async idempotent(
    tx: ParcelTransaction,
    context: MerchantContext,
    key: string,
    action: string,
    input: object,
    effect: () => Promise<string>,
  ) {
    const scopedKey = `merchant:${context.userId}:${key}`;
    const payloadHash = createHash('sha256')
      .update(JSON.stringify({ action, input }))
      .digest('hex');
    const previous = await tx.orm.public.MonetaryRequest.where({
      companyId: context.companyId,
      key: scopedKey,
    }).first();
    if (previous) {
      if (previous.payloadHash !== payloadHash)
        throw new ConflictException(
          'Idempotency key belongs to a different request',
        );
      return previous.resultId;
    }
    const resultId = await effect();
    await tx.orm.public.MonetaryRequest.create({
      companyId: context.companyId,
      key: scopedKey,
      payloadHash,
      resultId,
    });
    return resultId;
  }
}
