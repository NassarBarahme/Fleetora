#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2285ab0f18b62b34fb7d12d311301c42658d07891d7bbd9b9e2035276e932f93/contract';
import endContract from '../../snapshots/2285ab0f18b62b34fb7d12d311301c42658d07891d7bbd9b9e2035276e932f93/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract';
import startContract from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'merchants',
        column: col('pickupArea', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchants',
        column: col('pickupLandmark', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchants',
        column: col('pickupLocality', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
