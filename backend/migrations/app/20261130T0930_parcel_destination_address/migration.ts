#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/42423f78f368b58d8787c2f0f58a0a581f171ba0534946cc66b4f1321f8637f3/contract';
import startContract from '../../snapshots/42423f78f368b58d8787c2f0f58a0a581f171ba0534946cc66b4f1321f8637f3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract';
import endContract from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'shipments',
        column: col('destinationArea', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipments',
        column: col('destinationLandmark', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipments',
        column: col('destinationLocality', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
