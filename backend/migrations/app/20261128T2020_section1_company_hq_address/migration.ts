#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/8b332775331752e4c599be006e8254f8a9bc2fe8345c85e795a0efaa5e5cb58e/contract';
import endContract from '../../snapshots/8b332775331752e4c599be006e8254f8a9bc2fe8345c85e795a0efaa5e5cb58e/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c1cc3cc93a8d782d6855b05baf59d3f135515ee225fa0f23c3cb1e6d17c885a4/contract';
import startContract from '../../snapshots/c1cc3cc93a8d782d6855b05baf59d3f135515ee225fa0f23c3cb1e6d17c885a4/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'company_headquarters',
        column: col('landmark', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'company_headquarters',
        column: col('locality', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'company_headquarters',
        column: col('street', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
