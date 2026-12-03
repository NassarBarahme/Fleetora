import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { STAFF_ROLES } from '../staff/staff.types.js';
import { effectiveLimits, subscriptionToday, type Limits } from './subscription-policy.js';
import { hebronMonth, usageView } from './usage-policy.js';

const UNLIMITED: Limits = { maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null };

/**
 * OD-69..OD-73 / BR-049: a company's usage against its effective limits, SUPER_ADMIN only (OD-55).
 * Aggregate counts only, scoped by companyId on indexed columns: no customer, parcel or money data.
 */
@Injectable()
export class CompanyUsageRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  async read(actor: TokenPayload, companyId: string) {
    await this.platform.identity(actor);
    const orm = this.prisma.db.orm.public;
    const company = await orm.Company.where({ id: companyId }).first();
    if (!company) throw new NotFoundException('Company not found');
    const month = hebronMonth();
    const staffRoles = STAFF_ROLES.join(',');
    const [version, exceptions, [counts]] = await Promise.all([
      company.platformPlanVersionId ? orm.PlatformPlanVersion.where({ id: company.platformPlanVersionId }).first() : null,
      orm.CompanyLimitException.where({ companyId }).where((e) => e.removedAt.isNull()).all(),
      this.prisma.db.runtime().query(
        this.prisma.db.raw.sql`
          SELECT
            (SELECT count(*)::int FROM workers w WHERE w."companyId"=${companyId} AND w."offboardedAt" IS NULL) AS drivers,
            (SELECT count(*)::int FROM users u WHERE u."companyId"=${companyId} AND u."isActive" AND u.role::text = ANY(string_to_array(${staffRoles}, ','))) AS "staffUsers",
            (SELECT count(*)::int FROM merchants m WHERE m."companyId"=${companyId}) AS merchants,
            (SELECT count(*)::int FROM shipments s WHERE s."companyId"=${companyId}
              AND s."createdAt">=${month.from}::timestamptz AND s."createdAt"<${month.to}::timestamptz) AS "parcelsThisMonth"
        `
          .returnsRow({ drivers: 'pg/int4@1', staffUsers: 'pg/int4@1', merchants: 'pg/int4@1', parcelsThisMonth: 'pg/int4@1' })
          .build(),
      ),
    ]);
    const plan: Limits = version
      ? { maxDrivers: version.maxDrivers, maxStaffUsers: version.maxStaffUsers, maxMerchants: version.maxMerchants, maxParcelsPerMonth: version.maxParcelsPerMonth }
      : UNLIMITED;
    const limits = effectiveLimits(plan, exceptions, subscriptionToday());
    return {
      companyId,
      month,
      items: usageView(limits, counts ?? { drivers: 0, staffUsers: 0, merchants: 0, parcelsThisMonth: 0 }),
    };
  }
}
