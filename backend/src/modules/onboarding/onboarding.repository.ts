import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { enterCompany } from '../companies/company-access.gate.js';
import { deriveOnboarding, type OnboardingStatus } from './onboarding.js';

/** OD-47: Company Admin only. The access strategy loads `role` from the stored user. */
function adminCompany(actor: TokenPayload) {
  if (!actor?.sub) throw new UnauthorizedException();
  if (actor.role !== 'COMPANY_ADMIN' || !actor.orgId)
    throw new ForbiddenException('Company administrator access required');
  return actor.orgId;
}

@Injectable()
export class OnboardingRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** One tenant-scoped statement gathers every fact; `deriveOnboarding` decides the steps. */
  async status(actor: TokenPayload): Promise<OnboardingStatus & { companyId: string }> {
    const companyId = adminCompany(actor);
    const [row] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`
        SELECT
          EXISTS (SELECT 1 FROM company_headquarters h WHERE h."companyId"=${companyId}) AS "headquartersSet",
          (SELECT count(*)::int FROM delivery_zones z
            WHERE z."companyId"=${companyId} AND z.active AND z."baseFeeMinor">0) AS "activeZonesWithFee",
          (SELECT count(*)::int FROM plan_zone_tariffs t WHERE t."companyId"=${companyId}) AS "planZoneTariffs",
          (SELECT count(*)::int FROM delivery_zones z
            WHERE z."companyId"=${companyId}
              AND ((z.active AND z."baseFeeMinor">0) OR EXISTS (
                SELECT 1 FROM plan_zone_tariffs t WHERE t."companyId"=z."companyId" AND t."zoneId"=z.id))
              AND EXISTS (SELECT 1 FROM delivery_zone_localities l
                WHERE l."companyId"=z."companyId" AND l."zoneId"=z.id)) AS "linkedPricedZones",
          (SELECT count(*)::int FROM driver_accounts a
            JOIN users u ON u.id=a."userId" AND u."companyId"=a."companyId"
            WHERE a."companyId"=${companyId} AND u."isActive") AS "activatedDrivers",
          (SELECT count(*)::int FROM merchants m
            WHERE m."companyId"=${companyId} AND (m."activationStatus"='ACTIVE' OR EXISTS (
              SELECT 1 FROM merchant_invitations i
              WHERE i."companyId"=m."companyId" AND i."merchantId"=m.id AND i.role='OWNER'))) AS "invitedMerchants",
          (SELECT count(*)::int FROM merchants m
            WHERE m."companyId"=${companyId} AND m."activationStatus"='ACTIVE') AS "activeMerchants",
          (SELECT count(*)::int FROM (SELECT 1 FROM shipments s WHERE s."companyId"=${companyId} LIMIT 1) p) AS parcels,
          EXISTS (SELECT 1 FROM onboarding_dismissals d
            WHERE d."userId"=${actor.sub} AND d."companyId"=${companyId}) AS dismissed
      `
        .returnsRow({
          headquartersSet: 'pg/bool@1',
          activeZonesWithFee: 'pg/int4@1',
          planZoneTariffs: 'pg/int4@1',
          linkedPricedZones: 'pg/int4@1',
          activatedDrivers: 'pg/int4@1',
          invitedMerchants: 'pg/int4@1',
          activeMerchants: 'pg/int4@1',
          parcels: 'pg/int4@1',
          dismissed: 'pg/bool@1',
        })
        .build(),
    );
    if (!row) throw new ForbiddenException('Company administrator access required');
    return { companyId, ...deriveOnboarding(row) };
  }

  /**
   * OD-49: hides the checklist for this user only. The stored role and company are
   * rechecked under a row lock, and the insert is idempotent. OD-83: the company
   * state and signed access version are checked first, under a shared company
   * lock that suspension waits on; a denial keeps this endpoint's 403.
   */
  async dismiss(actor: TokenPayload) {
    const companyId = adminCompany(actor);
    await this.prisma.db.transaction(async (tx) => {
      const gate = await enterCompany(this.prisma, tx, companyId, 'onboarding.dismiss', {
        lock: 'share',
        tokenVersion: actor.companyVersion ?? 0,
      });
      if (!gate.decision.allowed)
        throw new ForbiddenException('Company administrator access required');
      await tx.execute(
        this.prisma.db.raw.sql`SELECT id FROM users WHERE id=${actor.sub} FOR UPDATE`
          .affectedCount()
          .build(),
      );
      const user = await tx.orm.public.User.where({ id: actor.sub }).first();
      if (!user?.isActive || user.role !== 'COMPANY_ADMIN' || user.companyId !== companyId)
        throw new ForbiddenException('Company administrator access required');
      await tx.execute(
        this.prisma.db.raw.sql`
          INSERT INTO onboarding_dismissals ("userId", "companyId")
          VALUES (${actor.sub}, ${companyId})
          ON CONFLICT ("userId") DO NOTHING`
          .affectedCount()
          .build(),
      );
    });
    return this.status(actor);
  }
}
