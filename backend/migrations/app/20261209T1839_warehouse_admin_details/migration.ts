#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract';
import startContract from '../../snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract';
import endContract from '../../snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'warehouse_events',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('details', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('warehouseId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'warehouses',
        column: col('contactName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'warehouses',
        column: col('instructions', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'warehouses',
        column: col('nameKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'warehouses',
        column: col('openingHours', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'warehouses',
        column: col('phone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'warehouses',
        constraint: 'warehouse_detail_lengths_9f0daf97',
        expression:
          '("phone" IS NULL OR length("phone") <= 30) AND ("contactName" IS NULL OR length("contactName") <= 120) AND ("openingHours" IS NULL OR length("openingHours") <= 300) AND ("instructions" IS NULL OR length("instructions") <= 1000)',
      }),
      rawSql({
        id: 'data.warehouses.name_key_backfill',
        label: 'Fill "nameKey" for every warehouse except later case-insensitive duplicates',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'warehouses' },
        },
        precheck: [
          {
            description: 'ensure the "nameKey" column exists',
            sql: `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warehouses' AND column_name = 'nameKey') AS "result"`,
            params: [],
          },
        ],
        execute: [
          {
            description: 'set the name key on the first warehouse of each company and name',
            sql: `UPDATE "public"."warehouses" AS w SET "nameKey" = r."key" FROM (SELECT "id", lower(btrim(regexp_replace("name", '\\s+', ' ', 'g'))) AS "key", row_number() OVER (PARTITION BY "companyId", lower(btrim(regexp_replace("name", '\\s+', ' ', 'g'))) ORDER BY ("archivedAt" IS NOT NULL), "createdAt", "id") AS "rank" FROM "public"."warehouses") AS r WHERE r."id" = w."id" AND r."rank" = 1`,
            params: [],
          },
          {
            description: 'warn, without naming anyone, when duplicates were left without a key',
            sql: `DO $$ DECLARE n integer; BEGIN SELECT count(*) INTO n FROM "public"."warehouses" WHERE "nameKey" IS NULL; IF n > 0 THEN RAISE WARNING 'warehouses: % existing warehouse(s) share a case-insensitive name with another one of the same company and keep a NULL nameKey; list them with the query in this migration', n; END IF; END $$`,
            params: [],
          },
        ],
        postcheck: [
          {
            description: 'ensure no key is shared and every warehouse without a key is a later duplicate of one that holds it',
            sql: `SELECT (NOT EXISTS (SELECT 1 FROM "public"."warehouses" WHERE "nameKey" IS NOT NULL GROUP BY "companyId", "nameKey" HAVING count(*) > 1) AND NOT EXISTS (SELECT 1 FROM "public"."warehouses" AS w WHERE w."nameKey" IS NULL AND NOT EXISTS (SELECT 1 FROM "public"."warehouses" AS o WHERE o."companyId" = w."companyId" AND o."nameKey" = lower(btrim(regexp_replace(w."name", '\\s+', ' ', 'g')))))) AS "result"`,
            params: [],
          },
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'warehouses',
        constraint: 'warehouses_companyId_nameKey_key',
        columns: ['companyId', 'nameKey'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'warehouse_events',
        index: 'warehouse_events_companyId_createdAt_idx_5377e5d5',
        columns: ['companyId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'warehouse_events',
        index: 'warehouse_events_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'warehouse_events',
        index: 'warehouse_events_warehouseId_companyId_idx_51e6a2af',
        columns: ['warehouseId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'warehouse_events',
        index: 'warehouse_events_warehouseId_createdAt_idx_8b03eb94',
        columns: ['warehouseId', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'warehouse_events',
        foreignKey: {
          name: 'warehouse_events_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'warehouse_events',
        foreignKey: {
          name: 'warehouse_events_warehouseId_companyId_fkey',
          columns: ['warehouseId', 'companyId'],
          references: { schema: 'public', table: 'warehouses', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
