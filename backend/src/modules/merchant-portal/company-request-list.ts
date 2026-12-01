import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParcelTransaction } from '../parcels/parcel-store.js';

/** Merchant display names for one page of company-scoped request rows. */
export async function merchantNames(
  tx: ParcelTransaction,
  companyId: string,
  rows: { merchantId: string }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row.merchantId))];
  if (!ids.length) return new Map();
  const merchants = await tx.orm.public.Merchant.where({ companyId })
    .where((m) => m.id.in(ids))
    .select('id', 'name')
    .all();
  return new Map(merchants.map((m) => [m.id, m.name]));
}

/** Pending (REQUESTED) total for a company request queue, used for its tab count. */
export async function pendingTotal(
  prisma: PrismaService,
  queue: 'merchant_parcel_requests' | 'merchant_settlement_requests',
  companyId: string,
): Promise<number> {
  const raw = prisma.db.raw;
  const query =
    queue === 'merchant_parcel_requests'
      ? raw.sql`SELECT count(*)::int AS total FROM merchant_parcel_requests WHERE "companyId"=${companyId} AND status='REQUESTED'`
      : raw.sql`SELECT count(*)::int AS total FROM merchant_settlement_requests WHERE "companyId"=${companyId} AND status='REQUESTED'`;
  const rows = await prisma.db
    .runtime()
    .query(query.returnsRow({ total: 'pg/int4@1' }).build());
  return rows[0]?.total ?? 0;
}
