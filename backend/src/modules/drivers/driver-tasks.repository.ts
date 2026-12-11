import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  DRIVER_PARCEL_FIELDS,
  DRIVER_TASK_FIELDS,
} from './driver-task.mapper.js';
import type {
  DriverHistoryStatus,
  DriverTaskStatus,
} from './driver-tasks.dto.js';
import { NO_SEARCH, type DriverSearch } from './driver-search.js';
import {
  DIACRITICS,
  FOLD_FROM,
  FOLD_TO,
} from '../platform-audit/audit-search.js';
import type { BusinessWindow } from './driver-history-range.js';
import type { ParcelTransaction } from '../parcels/parcel-store.js';
import type { CustodyTrackingInput } from './driver-custody-input.js';

/** Spaces and dashes are ignored in tracking numbers on both sides (v1.1 search). */
const TRACKING_SEPARATORS = '[[:space:]\u2010-\u2015-]';

/**
 * Driver API v1 reads. Every query is scoped by the company and the Worker
 * resolved from the persisted driver account, never by client input.
 */
@Injectable()
export class DriverTasksRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  get orm() {
    return this.prisma.db.orm.public;
  }

  /** OD-235: the merchant of each parcel of a task page (one query). */
  async merchantsOf(companyId: string, ids: readonly string[]) {
    if (!ids.length) return [];
    return this.orm.Shipment.where({ companyId })
      .where((shipment) => shipment.id.in([...ids]))
      .select('id', 'merchantId')
      .all();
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
    search: DriverSearch = NO_SEARCH,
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
            AND (${search.words}='' AND ${search.compact}='' OR (
              (${search.compact}<>'' AND strpos(regexp_replace(lower(coalesce("trackingNumber", '')), ${TRACKING_SEPARATORS}, '', 'g'), ${search.compact})>0)
              OR (${search.phone}<>'' AND right(regexp_replace(coalesce("recipientPhone", ''), '[^0-9]', '', 'g'), length(${search.phone}))=${search.phone})
              OR (${search.national}<>'' AND right(regexp_replace(coalesce("recipientPhone", ''), '[^0-9]', '', 'g'), length(${search.national}))=${search.national})
              OR (${search.words}<>'' AND NOT EXISTS (
                SELECT 1 FROM unnest(string_to_array(${search.words}, ' ')) AS w(word)
                WHERE strpos(lower(translate(regexp_replace(concat_ws(' ', "recipientName", "destinationLocality", "destinationArea", destination), ${DIACRITICS}, '', 'g'), ${FOLD_FROM}, ${FOLD_TO})), w.word)=0))
            ))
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

  /**
   * OD-230: this driver's parcels waiting for a receipt confirmation: assigned
   * to the driver's Worker, in a status start-delivery accepts (ASSIGNED,
   * FAILED_DELIVERY) and not in DRIVER custody. The OD-136 order and paging of
   * the tasks list, in two queries whatever the page size.
   */
  async pendingCustody(
    companyId: string,
    workerId: string,
    page: number,
    pageSize: number,
  ) {
    const [ordered] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH open AS (
          SELECT id, "createdAt",
            CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END AS rank
          FROM shipments
          WHERE "companyId"=${companyId} AND "workerId"=${workerId}
            AND status IN ('ASSIGNED', 'FAILED_DELIVERY')
            AND (custody <> 'DRIVER' OR EXISTS (
              -- OD-234: a staff move held under the company switch.
              SELECT 1 FROM shipment_custody_holds h
              JOIN companies c ON c.id=h."companyId" AND c."requireCustodyBeforeStart"
              WHERE h."shipmentId"=shipments.id AND h."companyId"=shipments."companyId"
                AND h.status=shipments.status AND h."attemptCount"=shipments."attemptCount"))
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
      .select(
        'id',
        'trackingNumber',
        'status',
        'priority',
        'recipientName',
        'destinationLocality',
        'destinationArea',
        'pieces',
        'revision',
      )
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      rows: ids.flatMap((id) => byId.get(id) ?? []),
      total: ordered?.total ?? 0,
    };
  }

  /**
   * OD-230: the id of this driver's parcel with this tracking number, inside
   * the caller's transaction. A 10-digit number matches exactly; a legacy
   * reference matches the stored value folded without spaces and dashes, upper
   * case, and only when exactly one of the driver's parcels matches.
   */
  async custodyParcelId(
    tx: ParcelTransaction,
    companyId: string,
    workerId: string,
    input: CustodyTrackingInput,
  ): Promise<string | null> {
    if (input.kind === 'NUMBER') {
      const row = await tx.orm.public.Shipment.where({
        companyId,
        workerId,
        trackingNumber: input.value,
      })
        .select('id')
        .first();
      return row?.id ?? null;
    }
    const rows = await tx.query(
      this.prisma.db.raw.sql`SELECT id FROM shipments
        WHERE "companyId"=${companyId} AND "workerId"=${workerId}
          AND upper(regexp_replace(coalesce("trackingNumber", ''), ${TRACKING_SEPARATORS}, '', 'g'))=${input.value}
        LIMIT 2`
        .returnsRow({ id: 'pg/text@1' })
        .build(),
    );
    return rows.length === 1 ? (rows[0]?.id ?? null) : null;
  }

  /**
   * One history page (DRIVER_API_V1 v1.1) in one query: the outcomes this
   * driver user recorded (ParcelAttempt, actor = the driver user, scoped by
   * company) inside the instant window, newest first with `id` as the
   * tie-break, the totals per outcome for the same window and search, and only
   * minimized parcel fields. The collection is shown only when this driver
   * recorded it on this delivery. Time bounds are instants compared as
   * timestamptz in PostgreSQL, never as text (OD-152).
   */
  async history(input: {
    companyId: string;
    userId: string;
    workerId: string;
    window: BusinessWindow;
    status: DriverHistoryStatus | undefined;
    search: DriverSearch;
    page: number;
    pageSize: number;
  }) {
    const { companyId, userId, workerId, window, search } = input;
    const outcome =
      input.status === 'DELIVERED'
        ? 'DELIVERED'
        : input.status === 'FAILED_DELIVERY'
          ? 'FAILED'
          : '';
    const [row] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH f AS (
          SELECT a.id, a."shipmentId", a.outcome, a.reason, a."createdAt",
            s."trackingNumber", s."recipientName", s."destinationLocality", s."destinationArea",
            s."codMinor", s."deliveryFeeMinor", s."serviceFeeMinor", s."feePayer", s."pricingMode", s.currency
          FROM parcel_attempts a
          JOIN shipments s ON s.id=a."shipmentId" AND s."companyId"=a."companyId"
          WHERE a."companyId"=${companyId} AND a."actorId"=${userId}
            AND a.outcome IN ('DELIVERED', 'FAILED')
            AND a."createdAt" >= ${window.start.toString()}::timestamptz
            AND a."createdAt" < ${window.endExclusive.toString()}::timestamptz
            AND (${search.words}='' AND ${search.compact}='' OR (
              (${search.compact}<>'' AND strpos(regexp_replace(lower(coalesce(s."trackingNumber", '')), ${TRACKING_SEPARATORS}, '', 'g'), ${search.compact})>0)
              OR (${search.words}<>'' AND NOT EXISTS (
                SELECT 1 FROM unnest(string_to_array(${search.words}, ' ')) AS w(word)
                WHERE strpos(lower(translate(regexp_replace(concat_ws(' ', s."recipientName", s."destinationLocality", s."destinationArea"), ${DIACRITICS}, '', 'g'), ${FOLD_FROM}, ${FOLD_TO})), w.word)=0))
            ))
        ), p AS (
          SELECT * FROM f WHERE ${outcome}='' OR f.outcome=${outcome}
          ORDER BY f."createdAt" DESC, f.id DESC
          LIMIT ${input.pageSize} OFFSET ${(input.page - 1) * input.pageSize}
        )
        SELECT
          (SELECT count(*)::int FROM f) AS "all",
          (SELECT count(*)::int FROM f WHERE f.outcome='DELIVERED') AS delivered,
          (SELECT count(*)::int FROM f WHERE f.outcome='FAILED') AS failed,
          COALESCE((SELECT json_agg(json_build_object(
              'id', p.id, 'parcelId', p."shipmentId", 'outcome', p.outcome, 'reason', p.reason,
              'finalizedAt', to_char(p."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
              'trackingNumber', p."trackingNumber", 'recipientName', p."recipientName",
              'destinationLocality', p."destinationLocality", 'destinationArea', p."destinationArea",
              'codMinor', p."codMinor"::text, 'deliveryFeeMinor', p."deliveryFeeMinor"::text,
              'serviceFeeMinor', p."serviceFeeMinor"::text, 'feePayer', p."feePayer",
              'pricingMode', p."pricingMode", 'currency', p.currency,
              'collectedMinor', c."amountMinor"::text, 'collectionCurrency', c.currency, 'collectionMethod', c.method
            ) ORDER BY p."createdAt" DESC, p.id DESC)
            FROM p LEFT JOIN cod_collections c ON p.outcome='DELIVERED'
              AND c."shipmentId"=p."shipmentId" AND c."companyId"=${companyId}
              AND c."recordedBy"=${userId} AND c."workerId"=${workerId}), '[]'::json) AS items`
        .returnsRow({
          all: 'pg/int4@1',
          delivered: 'pg/int4@1',
          failed: 'pg/int4@1',
          items: 'pg/json@1',
        })
        .build(),
    );
    return {
      totals: {
        all: row?.all ?? 0,
        delivered: row?.delivered ?? 0,
        failed: row?.failed ?? 0,
      },
      items: historyRows(row?.items),
    };
  }

  /**
   * The driver's day (DRIVER_API_V1 v1.1) in one query: open counts now, the
   * outcomes this driver user recorded in the business-day window, the money
   * fields of the open tasks (summed on the server with collectionTotal()),
   * this driver's own collections that day, and the company currency
   * (one currency per company, OD-02).
   */
  async daySummary(input: {
    companyId: string;
    userId: string;
    workerId: string;
    window: BusinessWindow;
  }) {
    const { companyId, userId, workerId, window } = input;
    const start = window.start.toString(),
      end = window.endExclusive.toString();
    const [row] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH open AS (
          SELECT status, "codMinor", "deliveryFeeMinor", "serviceFeeMinor", "feePayer", "pricingMode"
          FROM shipments
          WHERE "companyId"=${companyId} AND "workerId"=${workerId}
            AND status IN ('ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY')
        ), outcomes AS (
          SELECT outcome FROM parcel_attempts
          WHERE "companyId"=${companyId} AND "actorId"=${userId}
            AND "createdAt" >= ${start}::timestamptz AND "createdAt" < ${end}::timestamptz
        ), collected AS (
          SELECT "amountMinor" FROM cod_collections
          WHERE "companyId"=${companyId} AND "workerId"=${workerId} AND "recordedBy"=${userId}
            AND "collectedAt" >= ${start}::timestamptz AND "collectedAt" < ${end}::timestamptz
        )
        SELECT
          (SELECT currency FROM companies WHERE id=${companyId}) AS currency,
          (SELECT count(*)::int FROM open WHERE status='ASSIGNED') AS assigned,
          (SELECT count(*)::int FROM open WHERE status='OUT_FOR_DELIVERY') AS "outForDelivery",
          (SELECT count(*)::int FROM outcomes WHERE outcome='DELIVERED') AS delivered,
          (SELECT count(*)::int FROM outcomes WHERE outcome='FAILED') AS failed,
          (SELECT count(*)::int FROM collected) AS "codDeliveries",
          (SELECT COALESCE(sum("amountMinor"), 0)::text FROM collected) AS "collectedMinor",
          COALESCE((SELECT json_agg(json_build_object(
              'codMinor', "codMinor"::text, 'deliveryFeeMinor', "deliveryFeeMinor"::text,
              'serviceFeeMinor', "serviceFeeMinor"::text, 'feePayer', "feePayer", 'pricingMode', "pricingMode"))
            FROM open), '[]'::json) AS open`
        .returnsRow({
          currency: 'pg/text@1',
          assigned: 'pg/int4@1',
          outForDelivery: 'pg/int4@1',
          delivered: 'pg/int4@1',
          failed: 'pg/int4@1',
          codDeliveries: 'pg/int4@1',
          collectedMinor: 'pg/text@1',
          open: 'pg/json@1',
        })
        .build(),
    );
    if (!row?.currency) throw new Error('Driver company currency not found');
    return {
      currency: row.currency,
      assigned: row.assigned,
      outForDelivery: row.outForDelivery,
      delivered: row.delivered,
      failed: row.failed,
      codDeliveries: row.codDeliveries,
      collectedMinor: BigInt(row.collectedMinor),
      open: moneyRows(row.open),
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

export type DriverMoneyRow = {
  codMinor: bigint;
  deliveryFeeMinor: bigint;
  serviceFeeMinor: bigint;
  feePayer: string;
  pricingMode: string;
};

export type DriverHistoryRow = DriverMoneyRow & {
  id: string;
  parcelId: string;
  outcome: 'DELIVERED' | 'FAILED';
  reason: string | null;
  finalizedAt: string;
  trackingNumber: string | null;
  recipientName: string | null;
  destinationLocality: string | null;
  destinationArea: string | null;
  currency: string;
  collectedMinor: bigint | null;
  collectionCurrency: string | null;
  collectionMethod: string | null;
};

const shapeError = () => new Error('Unexpected driver history row shape');

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw shapeError();
  return Object.fromEntries(Object.entries(value));
}
function text(value: unknown): string {
  if (typeof value !== 'string') throw shapeError();
  return value;
}
function optionalText(value: unknown): string | null {
  return value === null || value === undefined ? null : text(value);
}
function minor(value: unknown): bigint {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) throw shapeError();
  return BigInt(value);
}
function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw shapeError();
  return value.map(record);
}
function money(row: Record<string, unknown>): DriverMoneyRow {
  return {
    codMinor: minor(row.codMinor),
    deliveryFeeMinor: minor(row.deliveryFeeMinor),
    serviceFeeMinor: minor(row.serviceFeeMinor),
    feePayer: text(row.feePayer),
    pricingMode: text(row.pricingMode),
  };
}

function moneyRows(value: unknown): DriverMoneyRow[] {
  return rows(value).map(money);
}

function historyRows(value: unknown): DriverHistoryRow[] {
  return rows(value).map((row) => {
    const outcome = text(row.outcome);
    if (outcome !== 'DELIVERED' && outcome !== 'FAILED') throw shapeError();
    return {
      ...money(row),
      id: text(row.id),
      parcelId: text(row.parcelId),
      outcome,
      reason: optionalText(row.reason),
      finalizedAt: text(row.finalizedAt),
      trackingNumber: optionalText(row.trackingNumber),
      recipientName: optionalText(row.recipientName),
      destinationLocality: optionalText(row.destinationLocality),
      destinationArea: optionalText(row.destinationArea),
      currency: text(row.currency),
      collectedMinor:
        row.collectedMinor === null || row.collectedMinor === undefined
          ? null
          : minor(row.collectedMinor),
      collectionCurrency: optionalText(row.collectionCurrency),
      collectionMethod: optionalText(row.collectionMethod),
    };
  });
}

/** The ordered id list of one page, as returned by json_agg. */
function pagedIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string'))
    throw new Error('Unexpected driver task page shape');
  return value;
}
