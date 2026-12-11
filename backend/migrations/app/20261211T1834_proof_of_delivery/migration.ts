#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4e45c093a9ff8b206d2c29544db75af51ec204037d2e1eb833eb0a41913194eb/contract';
import endContract from '../../snapshots/4e45c093a9ff8b206d2c29544db75af51ec204037d2e1eb833eb0a41913194eb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract';
import startContract from '../../snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract.json' with { type: 'json' };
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
        table: 'delivery_proofs',
        columns: [
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('attemptId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('photoId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('purgedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('recipientName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'delivery_proof_recipient_957de523',
            '"recipientName" IS NULL OR length("recipientName") BETWEEN 2 AND 80',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'merchant_proof_policies',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('merchantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('policy', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['merchantId']),
          checkExpression(
            'merchant_proof_policy_value_16a22777',
            "\"policy\" IN ('NONE','RECIPIENT_NAME','PHOTO')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'proof_photos',
        columns: [
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('attachedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('byteSize', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('height', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idempotencyKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('payloadHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('purgedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('shipmentId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('width', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('workerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'proof_photo_sizes_41e40c20',
            '("byteSize" IS NULL OR "byteSize" > 0) AND ("width" IS NULL OR "width" > 0) AND ("height" IS NULL OR "height" > 0)',
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('proofOfDeliveryPolicy', 'text', {
          notNull: true,
          default: lit('NONE'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'companies',
        constraint: 'company_proof_policy_c2a03b05',
        expression: "\"proofOfDeliveryPolicy\" IN ('NONE','RECIPIENT_NAME','PHOTO')",
      }),
      this.addUnique({
        schema: 'public',
        table: 'delivery_proofs',
        constraint: 'delivery_proofs_attemptId_key',
        columns: ['attemptId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'delivery_proofs',
        constraint: 'delivery_proofs_photoId_companyId_key',
        columns: ['photoId', 'companyId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'merchant_proof_policies',
        constraint: 'merchant_proof_policies_merchantId_companyId_key',
        columns: ['merchantId', 'companyId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'proof_photos',
        constraint: 'proof_photos_companyId_actorId_idempotencyKey_key',
        columns: ['companyId', 'actorId', 'idempotencyKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'proof_photos',
        constraint: 'proof_photos_storageKey_key',
        columns: ['storageKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'proof_photos',
        constraint: 'proof_photos_id_companyId_key',
        columns: ['id', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'delivery_proofs',
        index: 'delivery_proofs_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'delivery_proofs',
        index: 'delivery_proofs_companyId_shipmentId_idx_259d433a',
        columns: ['companyId', 'shipmentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'delivery_proofs',
        index: 'delivery_proofs_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'delivery_proofs',
        index: 'delivery_proofs_shipmentId_companyId_idx_ecb554d0',
        columns: ['shipmentId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_proof_policies',
        index: 'merchant_proof_policies_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'proof_photos',
        index: 'proof_photos_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'proof_photos',
        index: 'proof_photos_companyId_shipmentId_idx_259d433a',
        columns: ['companyId', 'shipmentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'proof_photos',
        index: 'proof_photos_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'proof_photos',
        index: 'proof_photos_shipmentId_companyId_idx_ecb554d0',
        columns: ['shipmentId', 'companyId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'delivery_proofs',
        foreignKey: {
          name: 'delivery_proofs_shipmentId_companyId_fkey',
          columns: ['shipmentId', 'companyId'],
          references: { schema: 'public', table: 'shipments', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'delivery_proofs',
        foreignKey: {
          name: 'delivery_proofs_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'delivery_proofs',
        foreignKey: {
          name: 'delivery_proofs_photoId_companyId_fkey',
          columns: ['photoId', 'companyId'],
          references: { schema: 'public', table: 'proof_photos', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_proof_policies',
        foreignKey: {
          name: 'merchant_proof_policies_merchantId_companyId_fkey',
          columns: ['merchantId', 'companyId'],
          references: { schema: 'public', table: 'merchants', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_proof_policies',
        foreignKey: {
          name: 'merchant_proof_policies_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'proof_photos',
        foreignKey: {
          name: 'proof_photos_shipmentId_companyId_fkey',
          columns: ['shipmentId', 'companyId'],
          references: { schema: 'public', table: 'shipments', columns: ['id', 'companyId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'proof_photos',
        foreignKey: {
          name: 'proof_photos_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
