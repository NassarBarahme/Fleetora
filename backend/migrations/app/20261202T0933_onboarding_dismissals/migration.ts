#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2285ab0f18b62b34fb7d12d311301c42658d07891d7bbd9b9e2035276e932f93/contract';
import startContract from '../../snapshots/2285ab0f18b62b34fb7d12d311301c42658d07891d7bbd9b9e2035276e932f93/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8f6e9595828bd644f760e3a4056b6cb5010980d72856cc400fa13b1a40e512d1/contract';
import endContract from '../../snapshots/8f6e9595828bd644f760e3a4056b6cb5010980d72856cc400fa13b1a40e512d1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'onboarding_dismissals',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('dismissedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['userId'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'onboarding_dismissals',
        constraint: 'onboarding_dismissals_userId_companyId_key',
        columns: ['userId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'onboarding_dismissals',
        index: 'onboarding_dismissals_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'onboarding_dismissals',
        foreignKey: {
          name: 'onboarding_dismissals_userId_companyId_fkey',
          columns: ['userId', 'companyId'],
          references: { schema: 'public', table: 'users', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
