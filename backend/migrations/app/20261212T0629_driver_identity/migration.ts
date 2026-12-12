#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4e45c093a9ff8b206d2c29544db75af51ec204037d2e1eb833eb0a41913194eb/contract';
import startContract from '../../snapshots/4e45c093a9ff8b206d2c29544db75af51ec204037d2e1eb833eb0a41913194eb/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a8d13a0bdce25cadf66a9e098ca577e2d4baecb242ba4802c5517caf3dd2464f/contract';
import endContract from '../../snapshots/a8d13a0bdce25cadf66a9e098ca577e2d4baecb242ba4802c5517caf3dd2464f/contract.json' with { type: 'json' };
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
        table: 'driver_password_resets',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('codeHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('consumedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('expiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('driver_password_reset_attempts_0969939d', '"attempts" >= 0'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'stored_files',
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
          col('deletedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('height', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('purpose', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('width', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'stored_file_purpose_c32224b6',
            "\"purpose\" IN ('LICENSE_FRONT','LICENSE_BACK','PROFILE_PHOTO','INCIDENT_PHOTO') AND (\"byteSize\" IS NULL OR \"byteSize\" > 0)",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('mustChangePassword', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('email', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('emailTokenExpiresAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('emailTokenHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('emailVerifiedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseAuthority', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseBackFileId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseExpiresOn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseFrontFileId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseGroups', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licenseNumber', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('licensePrintedCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('nationalIdCipher', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('nationalIdHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('nationalIdLast3', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'workers',
        column: col('profilePhotoFileId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'stored_files',
        constraint: 'stored_files_storageKey_key',
        columns: ['storageKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'stored_files',
        constraint: 'stored_files_id_companyId_key',
        columns: ['id', 'companyId'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'workers',
        constraint: 'worker_license_bd0a4728',
        expression:
          '("licenseGroups" IS NULL OR "licenseGroups" ~ \'^(MOTORCYCLE|PRIVATE|CARGO_LIGHT|CARGO_HEAVY|TRAILER|PUBLIC_TAXI|PUBLIC_BUS|TRACTOR|OTHER)(,(MOTORCYCLE|PRIVATE|CARGO_LIGHT|CARGO_HEAVY|TRAILER|PUBLIC_TAXI|PUBLIC_BUS|TRACTOR|OTHER))*$\') AND ("licensePrintedCode" IS NULL OR length("licensePrintedCode") BETWEEN 1 AND 8) AND ("licenseNumber" IS NULL OR length("licenseNumber") BETWEEN 1 AND 30) AND ("licenseAuthority" IS NULL OR "licenseAuthority" IN (\'PALESTINIAN_MOTC\',\'ISRAELI\',\'OTHER\')) AND ("licenseExpiresOn" IS NULL OR "licenseExpiresOn" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\') AND ("email" IS NULL OR length("email") BETWEEN 3 AND 254)',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'workers',
        constraint: 'worker_national_id_590ecd78',
        expression:
          '("nationalIdHash" IS NULL) = ("nationalIdCipher" IS NULL) AND ("nationalIdLast3" IS NULL OR "nationalIdLast3" ~ \'^[0-9]{3}$\')',
      }),
      this.addUnique({
        schema: 'public',
        table: 'workers',
        constraint: 'workers_companyId_nationalIdHash_key',
        columns: ['companyId', 'nationalIdHash'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_password_resets',
        index: 'driver_password_resets_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'driver_password_resets',
        index: 'driver_password_resets_userId_createdAt_idx_f726f04a',
        columns: ['userId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'stored_files',
        index: 'stored_files_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'stored_files',
        index: 'stored_files_companyId_purpose_idx_30e53cd7',
        columns: ['companyId', 'purpose'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'stored_files',
        index: 'stored_files_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'driver_password_resets',
        foreignKey: {
          name: 'driver_password_resets_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'stored_files',
        foreignKey: {
          name: 'stored_files_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
