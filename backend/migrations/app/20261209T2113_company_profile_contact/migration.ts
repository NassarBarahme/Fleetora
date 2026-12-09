#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract';
import endContract from '../../snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract';
import startContract from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('email', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('taxNumber', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('website', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'companies',
        constraint: 'company_profile_contact_acddecde',
        expression:
          '("email" IS NULL OR length("email") BETWEEN 3 AND 254) AND ("website" IS NULL OR (length("website") <= 2048 AND "website" ~* \'^https?://\')) AND ("taxNumber" IS NULL OR length("taxNumber") BETWEEN 1 AND 40)',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
