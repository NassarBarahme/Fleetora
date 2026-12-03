import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { countUsage, readEffectiveLimits } from './company-usage.counter.js';
import { hebronMonth, usageView } from './usage-policy.js';

/**
 * OD-69..OD-73 / BR-049: a company's usage against its effective limits, SUPER_ADMIN only (OD-55).
 * Aggregate counts only, scoped by companyId on indexed columns: no customer, parcel or money data.
 * Counts and limits come from the same functions plan enforcement uses (OD-87).
 */
@Injectable()
export class CompanyUsageRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  async read(actor: TokenPayload, companyId: string) {
    await this.platform.identity(actor);
    const db = this.prisma.db;
    const company = await db.orm.public.Company.where({ id: companyId }).first();
    if (!company) throw new NotFoundException('Company not found');
    const month = hebronMonth();
    const [limits, counts] = await Promise.all([
      readEffectiveLimits(db, companyId),
      countUsage(db, db.runtime(), companyId, month),
    ]);
    return { companyId, month, items: usageView(limits, counts) };
  }
}
