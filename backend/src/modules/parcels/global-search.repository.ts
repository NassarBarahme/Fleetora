import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { capabilities, company } from './parcel-domain.js';
import {
  GLOBAL_SEARCH_LIMIT,
  SEARCH_FOLD_FROM,
  SEARCH_FOLD_TO,
  SEARCH_MARKS,
  parseGlobalSearch,
  type GlobalSearchTerm,
} from './global-search.js';

export type GlobalSearchResult = {
  companyId: string;
  /** A group is null when the role has no page for it; an empty array means no match. */
  parcels: { id: string; trackingNumber: string; recipientName: string; recipientPhone: string; status: string }[] | null;
  merchants: { id: string; name: string; phone: string }[] | null;
  drivers: { id: string; name: string; phone: string }[] | null;
};

/** The roles that have a Merchants page (see frontend `workspace-access.ts`). */
const MERCHANT_ROLES = ['COMPANY_ADMIN', 'OPERATIONS', 'ACCOUNTANT'];

/**
 * OD-220: one read-only, tenant-scoped query per group, each only for roles whose page lists that
 * record kind. Fixed SQL with bound values; nothing is written, so a keystroke leaves no audit row.
 */
@Injectable()
export class GlobalSearchRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Throws 401/403 for anyone who has no company workspace to search. */
  authorize(actor: TokenPayload): string {
    return company(actor, 'view');
  }

  async search(actor: TokenPayload, input: string): Promise<GlobalSearchResult> {
    const companyId = this.authorize(actor);
    const caps = capabilities(actor.role);
    if (!caps.view) throw new ForbiddenException('Operation is not permitted');
    const groups = { parcels: true, merchants: MERCHANT_ROLES.includes(actor.role), drivers: caps.manageDrivers };
    const parsed = parseGlobalSearch(input);
    const [parcels, merchants, drivers] = await Promise.all([
      groups.parcels ? (parsed ? this.parcels(companyId, parsed) : []) : null,
      groups.merchants ? (parsed ? this.named('merchants', companyId, parsed) : []) : null,
      groups.drivers ? (parsed ? this.named('workers', companyId, parsed) : []) : null,
    ]);
    return { companyId, parcels, merchants, drivers };
  }

  private async parcels(companyId: string, q: GlobalSearchTerm) {
    const raw = this.prisma.db.raw;
    const rows = await this.prisma.db.runtime().query(
      raw.sql`
        SELECT s.id, s."trackingNumber" AS "trackingNumber", coalesce(s."recipientName", '') AS "recipientName",
               coalesce(s."recipientPhone", '') AS "recipientPhone", s.status::text AS status
        FROM shipments s
        WHERE s."companyId"=${companyId} AND s."trackingNumber" IS NOT NULL
          AND (s."trackingNumber" ILIKE ${q.trackingPattern}
            OR (${q.phone}<>'' AND strpos(regexp_replace(coalesce(s."recipientPhone", ''), '[^0-9]', '', 'g'), ${q.phone})>0))
        ORDER BY s."createdAt" DESC, s.id
        LIMIT ${GLOBAL_SEARCH_LIMIT}
      `
        .returnsRow({
          id: 'pg/text@1',
          trackingNumber: 'pg/text@1',
          recipientName: 'pg/text@1',
          recipientPhone: 'pg/text@1',
          status: 'pg/text@1',
        })
        .build(),
    );
    return rows.map((row) => ({ ...row }));
  }

  /** Merchants and drivers: the name folded like every other lookup, or the phone digits. */
  private async named(table: 'merchants' | 'workers', companyId: string, q: GlobalSearchTerm) {
    const raw = this.prisma.db.raw;
    const from = SEARCH_FOLD_FROM;
    const to = SEARCH_FOLD_TO;
    const marks = SEARCH_MARKS;
    const query =
      table === 'merchants'
        ? raw.sql`
          SELECT id, name, phone FROM merchants
          WHERE "companyId"=${companyId}
            AND (strpos(lower(translate(regexp_replace(name, ${marks}, '', 'g'), ${from}, ${to})), ${q.term})>0
              OR (${q.phone}<>'' AND strpos(regexp_replace(phone, '[^0-9]', '', 'g'), ${q.phone})>0))
          ORDER BY name, id LIMIT ${GLOBAL_SEARCH_LIMIT}`
        : raw.sql`
          SELECT id, "fullName" AS name, phone FROM workers
          WHERE "companyId"=${companyId}
            AND (strpos(lower(translate(regexp_replace("fullName", ${marks}, '', 'g'), ${from}, ${to})), ${q.term})>0
              OR (${q.phone}<>'' AND strpos(regexp_replace(phone, '[^0-9]', '', 'g'), ${q.phone})>0))
          ORDER BY "fullName", id LIMIT ${GLOBAL_SEARCH_LIMIT}`;
    const rows = await this.prisma.db
      .runtime()
      .query(query.returnsRow({ id: 'pg/text@1', name: 'pg/text@1', phone: 'pg/text@1' }).build());
    return rows.map((row) => ({ ...row }));
  }
}
