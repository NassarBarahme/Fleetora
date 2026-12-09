#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9bec8b3db0877cf4df4fc81ca28094c6a5bca03f5a68b372b95697c0fa88fdf4/contract';
import endContract from '../../snapshots/9bec8b3db0877cf4df4fc81ca28094c6a5bca03f5a68b372b95697c0fa88fdf4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract';
import startContract from '../../snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'company_logos',
        columns: [
          col('byteSize', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('bytes', 'bytea', { notNull: true, codecRef: { codecId: 'pg/bytea@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('contentType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('version', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
        ],
        constraints: [
          primaryKey(['companyId']),
          checkExpression('company_logos_content_type_5fbc4ffe', '"contentType" = \'image/webp\''),
          checkExpression(
            'company_logos_size_047d4f68',
            '"byteSize" > 0 AND "byteSize" <= 1048576 AND octet_length("bytes") = "byteSize"',
          ),
          checkExpression('company_logos_version_efca705d', '"version" > 0'),
        ],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_logos',
        foreignKey: {
          name: 'company_logos_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
