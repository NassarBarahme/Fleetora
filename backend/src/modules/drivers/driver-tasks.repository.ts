import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  DRIVER_PARCEL_FIELDS,
  DRIVER_TASK_FIELDS,
} from './driver-task.mapper.js';
import type { DriverTaskStatus } from './driver-tasks.dto.js';

/**
 * Driver API v1 reads. Every query is scoped by the company and the Worker
 * resolved from the persisted driver account, never by client input.
 */
@Injectable()
export class DriverTasksRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private get orm() {
    return this.prisma.db.orm.public;
  }

  /** The persisted driver account of this user in this company, with its Worker. */
  account(userId: string, companyId: string) {
    return this.orm.DriverAccount.where({ userId, companyId })
      .select('workerId')
      .include('worker', (worker) =>
        worker.where({ companyId }).select('id', 'offboardedAt'),
      )
      .first();
  }

  /**
   * One page of the driver's tasks plus the total, in two queries whatever the
   * page size. OD-136 order: priority rank (URGENT 0, HIGH 1, NORMAL 2, by an
   * explicit CASE, not the column's text or enum order), then createdAt, then
   * id, so pages of a static list never repeat or skip a task. The first query
   * pages ids and counts in SQL; the second loads those rows through the ORM.
   */
  async tasks(
    companyId: string,
    workerId: string,
    statuses: readonly DriverTaskStatus[],
    page: number,
    pageSize: number,
  ) {
    // Three bind slots; a single-status filter repeats its value.
    const [first, second = first, third = first] = statuses;
    const [ordered] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH open AS (
          SELECT id, "createdAt",
            CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END AS rank
          FROM shipments
          WHERE "companyId"=${companyId} AND "workerId"=${workerId}
            AND status IN (${first}, ${second}, ${third})
        ), page AS (
          SELECT id, rank, "createdAt" FROM open
          ORDER BY rank, "createdAt", id
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
        )
        SELECT (SELECT count(*)::int FROM open) AS total,
          COALESCE((SELECT json_agg(id ORDER BY rank, "createdAt", id) FROM page), '[]'::json) AS ids`
        .returnsRow({ total: 'pg/int4@1', ids: 'pg/json@1' })
        .build(),
    );
    const ids = pagedIds(ordered?.ids);
    if (!ids.length) return { rows: [], total: ordered?.total ?? 0 };
    const rows = await this.orm.Shipment.where({ companyId, workerId })
      .where((shipment) => shipment.id.in(ids))
      .select(...DRIVER_TASK_FIELDS)
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      rows: ids.flatMap((id) => byId.get(id) ?? []),
      total: ordered?.total ?? 0,
    };
  }

  /** A parcel assigned to this driver in this company, or null. */
  parcel(companyId: string, workerId: string, id: string) {
    return this.orm.Shipment.where({ id, companyId, workerId })
      .select(...DRIVER_PARCEL_FIELDS)
      .first();
  }

  attempts(companyId: string, shipmentId: string) {
    return this.orm.ParcelAttempt.where({ companyId, shipmentId })
      .select('outcome', 'reason', 'note', 'createdAt')
      .orderBy([
        (attempt) => attempt.createdAt.asc(),
        (attempt) => attempt.id.asc(),
      ])
      .all();
  }

  async merchantName(companyId: string, merchantId: string | null) {
    if (!merchantId) return null;
    const merchant = await this.orm.Merchant.where({ companyId, id: merchantId })
      .select('name')
      .first();
    return merchant?.name ?? null;
  }
}

/** The ordered id list of one page, as returned by json_agg. */
function pagedIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string'))
    throw new Error('Unexpected driver task page shape');
  return value;
}
