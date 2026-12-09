import { Inject, Injectable } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { businessDate } from '../../common/business-time.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ATTENTION_EXPIRY_DAYS, ATTENTION_REASONS, attentionReasons, sortAttention, type AttentionReason } from './company-attention.js';
import { readNearLimitCompanies } from './company-usage.counter.js';
import { readGraceDays } from './subscription-phase.js';

const ITEMS_LIMIT = 50;

/**
 * Needs-attention inbox for the platform dashboard, SUPER_ADMIN only (OD-55). Company name, status, the
 * reasons and which limits are near: aggregate facts only, no customer or money data (BR-049). Uses the
 * same phase, expiry and near-limit rules as the company-list filters (`company-attention.ts`).
 */
@Injectable()
export class CompanyAttentionRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  async read(actor: TokenPayload, now = Temporal.Now.instant()) {
    await this.platform.identity(actor);
    const db = this.prisma.db;
    const today = businessDate(now);
    const graceDays = await readGraceDays(db.orm.public);
    const raw = db.raw;
    const companies = await db.runtime().query(
      raw.sql`
        SELECT c.id, c.name, (CASE WHEN c.suspended THEN 'SUSPENDED' ELSE c."approvalStatus"::text END) AS status, cur."endsOn" AS "endsOn"
        FROM companies c
        LEFT JOIN LATERAL (SELECT a."endsOn" FROM company_plan_assignments a WHERE a."companyId" = c.id ORDER BY a.sequence DESC LIMIT 1) cur ON true
        WHERE NOT c.suspended AND c."approvalStatus"::text IN ('PENDING', 'ACTIVE')
      `
        .returnsRow({ id: 'pg/text@1', name: 'pg/text@1', status: 'pg/text@1', endsOn: { codecId: 'pg/text@1', nullable: true } })
        .build(),
    );
    const active = companies.filter((company) => company.status === 'ACTIVE').map((company) => company.id);
    const near = await readNearLimitCompanies(db, active, today);
    const rows = sortAttention(
      companies.flatMap((company) => {
        const nearLimit = near.get(company.id) ?? [];
        const reasons = attentionReasons({ status: company.status, endsOn: company.endsOn, graceDays, today, nearLimit });
        return reasons.length ? [{ companyId: company.id, name: company.name, status: company.status, endsOn: company.endsOn, reasons, nearLimit }] : [];
      }),
    );
    const counts = Object.fromEntries(ATTENTION_REASONS.map((reason) => [reason, rows.filter((row) => row.reasons.includes(reason)).length])) as Record<AttentionReason, number>;
    return { asOf: now.toString(), expiryDays: ATTENTION_EXPIRY_DAYS, total: rows.length, counts, items: rows.slice(0, ITEMS_LIMIT) };
  }
}
