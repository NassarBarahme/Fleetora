#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract';
import startContract from '../../snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract';
import endContract from '../../snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

// OD-95/OD-96: additive only. One new table for the platform-wide grace length; no existing table changes.
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'platform_settings',
        columns: [
          col('graceDays', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revision', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'platform_settings_terms_3e53c633',
            '"id" = \'PLATFORM\' AND "graceDays" BETWEEN 0 AND 90 AND "revision" > 0',
          ),
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
