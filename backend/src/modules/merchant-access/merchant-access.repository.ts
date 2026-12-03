import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type CompanyOperation,
  type ReadOnlyAudience,
  enterCompany,
} from '../companies/company-access.gate.js';

export type MerchantTransaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];
export type MerchantOrm = MerchantTransaction['orm']['public'];

@Injectable()
export class MerchantAccessRepository {
  constructor(@Inject(PrismaService) readonly prisma: PrismaService) {}
  get orm() {
    return this.prisma.db.orm.public;
  }

  /**
   * Pass `session` for an authenticated actor: its signed company access
   * version is compared under the company lock (OD-83), and a stale version
   * keeps the caller's established 403 message. Invitees have no session.
   */
  async transaction<T>(
    companyId: string,
    access: CompanyOperation,
    operation: (tx: MerchantTransaction) => Promise<T>,
    session?: { tokenVersion: number; staleMessage: string },
    audience: ReadOnlyAudience = 'company',
  ): Promise<T> {
    try {
      return await this.prisma.db.transaction(async (tx) => {
        const gate = await enterCompany(
          this.prisma,
          tx,
          companyId,
          access,
          { ...(session ? { tokenVersion: session.tokenVersion } : {}), audience },
        );
        if (!gate.decision.allowed) {
          if (session && gate.decision.reason === 'STALE_VERSION')
            throw new ForbiddenException(session.staleMessage);
          throw new UnauthorizedException();
        }
        return operation(tx);
      });
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      if (
        error &&
        typeof error === 'object' &&
        (('code' in error &&
          ['23505', '23503', '40001', '40P01', 'P2002', 'P2003'].includes(
            String(error.code),
          )) ||
          ('sqlState' in error &&
            ['23505', '23503', '40001', '40P01'].includes(
              String(error.sqlState),
            )))
      ) {
        throw new ConflictException(
          'Membership or invitation changed; retry the operation',
        );
      }
      throw new InternalServerErrorException(
        'Merchant access operation could not be completed',
        { cause: error },
      );
    }
  }

  async lockUser(tx: MerchantTransaction, userId: string) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "users" WHERE "id"=${userId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
  }
  async lockMembership(tx: MerchantTransaction, userId: string) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "merchant_memberships" WHERE "userId"=${userId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
  }
  async lockMerchant(
    tx: MerchantTransaction,
    merchantId: string,
    companyId: string,
  ) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "merchants" WHERE "id"=${merchantId} AND "companyId"=${companyId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
  }
  async lockInvitation(tx: MerchantTransaction, id: string, companyId: string) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "merchant_invitations" WHERE "id"=${id} AND "companyId"=${companyId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
  }
  async audit(
    tx: MerchantTransaction,
    companyId: string,
    merchantId: string,
    actorId: string,
    action: string,
    details: Record<string, string | string[] | boolean | null>,
  ) {
    await tx.orm.public.MerchantAccessEvent.create({
      companyId,
      merchantId,
      actorId,
      action,
      details,
    });
  }
}
