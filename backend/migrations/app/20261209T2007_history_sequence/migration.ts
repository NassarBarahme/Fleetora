#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract';
import endContract from '../../snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract';
import startContract from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

/** The history tables that gain an insertion-order sequence, with the column that holds each row's time. */
const HISTORY = [
  ['company_access_events', 'createdAt'],
  ['company_limit_exceptions', 'createdAt'],
  ['company_payments', 'createdAt'],
  ['merchant_access_events', 'createdAt'],
  ['platform_access_events', 'createdAt'],
  ['platform_plan_events', 'createdAt'],
  ['shipment_history', 'occurredAt'],
] as const;

/**
 * Adding a serial column numbers existing rows in physical order. Renumber them by time (then by that
 * first numbering, so rows with one timestamp keep their physical order) and move the sequence past
 * them, so the new column is consistent with creation order for old and new rows alike.
 * The postcheck is false while the numbering disagrees with the timestamps, so the step cannot be
 * skipped as "already done" on data that needs it, and true on an empty table.
 */
function renumber(table: string, time: string) {
  const quoted = '"public"."' + table + '"';
  return rawSql({
    id: 'data.' + table + '.sequence_in_creation_order',
    label: 'Number existing "' + table + '" rows in creation order',
    operationClass: 'additive',
    target: { id: 'postgres', details: { schema: 'public', objectType: 'table', name: table } },
    precheck: [
      {
        description: 'ensure the "sequence" column exists',
        sql: "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '" + table + "' AND column_name = 'sequence') AS \"result\"",
        params: [],
      },
    ],
    execute: [
      {
        description: 'renumber the rows by their time, then by their first number',
        sql: 'UPDATE ' + quoted + ' AS t SET "sequence" = r."n" FROM (SELECT "id", row_number() OVER (ORDER BY "' + time + '", "sequence") AS "n" FROM ' + quoted + ') AS r WHERE r."id" = t."id"',
        params: [],
      },
      {
        description: 'continue the sequence after the highest number',
        sql: "SELECT setval(pg_get_serial_sequence('" + quoted + "', 'sequence'), greatest((SELECT max(\"sequence\") FROM " + quoted + '), 1), (SELECT count(*) > 0 FROM ' + quoted + '))',
        params: [],
      },
    ],
    postcheck: [
      {
        description: 'ensure the numbers never decrease along the timestamps',
        sql: 'SELECT NOT EXISTS (SELECT 1 FROM (SELECT "sequence", lag("sequence") OVER (ORDER BY "' + time + '", "sequence") AS "prev" FROM ' + quoted + ') AS x WHERE x."prev" > x."sequence") AS "result"',
        params: [],
      },
    ],
  });
}

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'company_access_events',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'company_limit_exceptions',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'company_payments',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_access_events',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'platform_access_events',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'platform_plan_events',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipment_history',
        column: col('sequence', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
      }),
      ...HISTORY.map(([table, time]) => renumber(table, time)),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
