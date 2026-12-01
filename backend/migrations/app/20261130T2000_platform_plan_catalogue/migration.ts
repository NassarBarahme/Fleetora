#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0c2c0f4f629b1db29170478244b31f6f041f8b19f539d27796533a804e2e35e7/contract';
import endContract from '../../snapshots/0c2c0f4f629b1db29170478244b31f6f041f8b19f539d27796533a804e2e35e7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract';
import startContract from '../../snapshots/f6ab030ef645f5c71ff379a165f4aa7a95e3a7f6856ba5f5f7bdeed3679ce2c1/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
} from '@prisma/orm-postgres/migration';

// OD-17/OD-57: create the locked Legacy plan (unlimited, no expiry) and link every existing
// company to Legacy v1, whatever its approval or suspension state. Additive and idempotent:
// rerunning inserts nothing and changes no existing link. The deprecated companies.plan
// enum (OD-56), company revisions and all other data are left unchanged.
const LEGACY_PLAN = `INSERT INTO "public"."platform_plans" ("id","status","systemKey","revision","currentVersion","createdAt","updatedAt")
VALUES (gen_random_uuid()::text,'ACTIVE','LEGACY',1,1,now(),now())
ON CONFLICT ("systemKey") DO NOTHING`;
const LEGACY_VERSION = `INSERT INTO "public"."platform_plan_versions" ("id","planId","version","nameAr","nameEn","descriptionAr","descriptionEn","createdAt")
SELECT gen_random_uuid()::text,p."id",1,'الباقة القديمة','Legacy','باقة الشركات الحالية: بلا حدود وبلا انتهاء.','Plan for existing companies: unlimited, no expiry.',now()
FROM "public"."platform_plans" p WHERE p."systemKey" = 'LEGACY'
ON CONFLICT ("planId","version") DO NOTHING`;
const LINK_COMPANIES = `UPDATE "public"."companies" c SET "platformPlanVersionId" = v."id"
FROM "public"."platform_plan_versions" v JOIN "public"."platform_plans" p ON p."id" = v."planId"
WHERE p."systemKey" = 'LEGACY' AND v."version" = 1 AND c."platformPlanVersionId" IS NULL`;
const LEGACY_READY = `SELECT (SELECT count(*) FROM "public"."platform_plans" p JOIN "public"."platform_plan_versions" v ON v."planId" = p."id" WHERE p."systemKey" = 'LEGACY' AND p."status" = 'ACTIVE' AND p."currentVersion" = 1 AND v."version" = 1 AND v."maxDrivers" IS NULL AND v."maxStaffUsers" IS NULL AND v."maxMerchants" IS NULL AND v."maxParcelsPerMonth" IS NULL) = 1 AND NOT EXISTS (SELECT 1 FROM "public"."companies" WHERE "platformPlanVersionId" IS NULL) AS "result"`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'platform_plan_events',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('details', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('planId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('versionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'platform_plan_versions',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionAr', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionEn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('maxDrivers', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('maxMerchants', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('maxParcelsPerMonth', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('maxStaffUsers', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('nameAr', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('nameEn', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('planId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('version', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'platform_plan_version_terms_608d23d4',
            '"version" > 0 AND length(btrim("nameAr")) BETWEEN 1 AND 120 AND length(btrim("nameEn")) BETWEEN 1 AND 120 AND ("descriptionAr" IS NULL OR length("descriptionAr") <= 500) AND ("descriptionEn" IS NULL OR length("descriptionEn") <= 500) AND ("maxDrivers" IS NULL OR "maxDrivers" >= 0) AND ("maxStaffUsers" IS NULL OR "maxStaffUsers" >= 0) AND ("maxMerchants" IS NULL OR "maxMerchants" >= 0) AND ("maxParcelsPerMonth" IS NULL OR "maxParcelsPerMonth" >= 0)',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'platform_plans',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('currentVersion', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('ACTIVE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('systemKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'platform_plan_terms_bdd7aaf7',
            '"revision" > 0 AND "currentVersion" > 0 AND ("systemKey" IS NULL OR "systemKey" = \'LEGACY\')',
          ),
          checkExpression(
            'platform_plans_status_check_aef30f3b',
            "\"status\" IN ('ACTIVE', 'ARCHIVED')",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'companies',
        column: col('platformPlanVersionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'platform_plan_versions',
        constraint: 'platform_plan_versions_planId_version_key',
        columns: ['planId', 'version'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'platform_plans',
        constraint: 'platform_plans_systemKey_key',
        columns: ['systemKey'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'companies',
        index: 'companies_platformPlanVersionId_idx_b0a1c1b3',
        columns: ['platformPlanVersionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plan_events',
        index: 'platform_plan_events_planId_createdAt_idx_02f351bc',
        columns: ['planId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plan_events',
        index: 'platform_plan_events_planId_idx_5b32079a',
        columns: ['planId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plan_events',
        index: 'platform_plan_events_versionId_idx_ef8aa804',
        columns: ['versionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plan_versions',
        index: 'platform_plan_versions_planId_idx_5b32079a',
        columns: ['planId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plans',
        index: 'platform_plans_status_createdAt_idx_58610442',
        columns: ['status', 'createdAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'platform_plan_events',
        foreignKey: {
          name: 'platform_plan_events_planId_fkey',
          columns: ['planId'],
          references: { schema: 'public', table: 'platform_plans', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'platform_plan_events',
        foreignKey: {
          name: 'platform_plan_events_versionId_fkey',
          columns: ['versionId'],
          references: { schema: 'public', table: 'platform_plan_versions', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'platform_plan_versions',
        foreignKey: {
          name: 'platform_plan_versions_planId_fkey',
          columns: ['planId'],
          references: { schema: 'public', table: 'platform_plans', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'companies',
        foreignKey: {
          name: 'companies_platformPlanVersionId_fkey',
          columns: ['platformPlanVersionId'],
          references: { schema: 'public', table: 'platform_plan_versions', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      rawSql({
        id: 'data.platform_plans.legacy_baseline',
        label: 'Create the Legacy plan and link every company to Legacy v1 (OD-17, OD-57)',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'platform_plans' },
        },
        precheck: [],
        execute: [
          { description: 'create the Legacy plan once', sql: LEGACY_PLAN, params: [] },
          { description: 'create Legacy version 1 once (all limits unlimited)', sql: LEGACY_VERSION, params: [] },
          { description: 'link every unlinked company to Legacy v1', sql: LINK_COMPANIES, params: [] },
        ],
        postcheck: [
          { description: 'ensure one unlimited Legacy v1 exists and every company is linked', sql: LEGACY_READY, params: [] },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
