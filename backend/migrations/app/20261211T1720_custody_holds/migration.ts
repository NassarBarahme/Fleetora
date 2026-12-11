#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract';
import startContract from '../../snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract';
import endContract from '../../snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'shipment_custody_holds',
        columns: [
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('attemptCount', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['shipmentId']),
          checkExpression('shipment_custody_hold_attempts_4af2da32', '"attemptCount" >= 0'),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'shipment_custody_holds',
        constraint: 'shipment_custody_holds_shipmentId_companyId_key',
        columns: ['shipmentId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'shipment_custody_holds',
        index: 'shipment_custody_holds_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shipment_custody_holds',
        foreignKey: {
          name: 'shipment_custody_holds_shipmentId_companyId_fkey',
          columns: ['shipmentId', 'companyId'],
          references: { schema: 'public', table: 'shipments', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shipment_custody_holds',
        foreignKey: {
          name: 'shipment_custody_holds_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
