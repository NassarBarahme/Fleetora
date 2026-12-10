#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract';
import startContract from '../../snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract';
import endContract from '../../snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract.json' with { type: 'json' };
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
