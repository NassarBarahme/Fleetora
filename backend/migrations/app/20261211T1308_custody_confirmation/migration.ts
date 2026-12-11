#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/10dca7c185dc943d1654f8a2a2db6333bf021e660c64d1014b1961b9726820bf/contract';
import startContract from '../../snapshots/10dca7c185dc943d1654f8a2a2db6333bf021e660c64d1014b1961b9726820bf/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract';
import endContract from '../../snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('requireCustodyBeforeStart', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipment_history',
        column: col('source', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'shipment_history',
        constraint: 'shipment_history_source_6c678b59',
        expression: "\"source\" IS NULL OR \"source\" IN ('MANUAL','SCAN','ADMIN_OVERRIDE')",
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
