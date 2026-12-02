#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0c2c0f4f629b1db29170478244b31f6f041f8b19f539d27796533a804e2e35e7/contract';
import startContract from '../../snapshots/0c2c0f4f629b1db29170478244b31f6f041f8b19f539d27796533a804e2e35e7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/41b4d2965044d3ba15c39ac90d341ce279880fa60323a9a19437cfc29d86ed5a/contract';
import endContract from '../../snapshots/41b4d2965044d3ba15c39ac90d341ce279880fa60323a9a19437cfc29d86ed5a/contract.json' with { type: 'json' };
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

// OD-57/OD-62: every company is already linked to a plan version (Legacy v1 since the catalogue
// migration). Record that link as assignment 1, starting on the Asia/Hebron day the company was
// created, with no end and no actor. Additive and idempotent: companies that already have history
// are skipped, and no company row (link, revision, timestamps) is changed.
const BASELINE_ASSIGNMENTS = `INSERT INTO "public"."company_plan_assignments" ("id","companyId","sequence","planVersionId","previousVersionId","startsOn","endsOn","reason","actorId","createdAt")
SELECT gen_random_uuid()::text, c."id", 1, c."platformPlanVersionId", NULL,
  to_char((c."createdAt" AT TIME ZONE 'Asia/Hebron')::date, 'YYYY-MM-DD'), NULL, 'Initial plan link (OD-57)', NULL, now()
FROM "public"."companies" c
WHERE c."platformPlanVersionId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "public"."company_plan_assignments" a WHERE a."companyId" = c."id")`;
const BASELINE_READY = `SELECT NOT EXISTS (
  SELECT 1 FROM "public"."companies" c
  WHERE c."platformPlanVersionId" IS DISTINCT FROM (
    SELECT a."planVersionId" FROM "public"."company_plan_assignments" a
    WHERE a."companyId" = c."id" ORDER BY a."sequence" DESC LIMIT 1)
) AS "result"`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'company_limit_exceptions',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('createdById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('endsOn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('limitKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('removedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('removedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('value', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'company_limit_exception_terms_1277fcdc',
            '"limitKey" IN (\'maxDrivers\',\'maxStaffUsers\',\'maxMerchants\',\'maxParcelsPerMonth\') AND ("value" IS NULL OR "value" >= 0) AND length(btrim("reason")) BETWEEN 1 AND 500 AND ("endsOn" IS NULL OR "endsOn" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\') AND "revision" > 0 AND (("removedAt" IS NULL) = ("removedById" IS NULL))',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'company_payments',
        columns: [
          col('amountMinor', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('note', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('periodFrom', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('periodTo', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('recordedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('voidReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('voidedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('voidedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'company_payment_terms_d8cd0636',
            '"periodFrom" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\' AND "periodTo" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\' AND "periodFrom" <= "periodTo" AND "amountMinor" > 0 AND "currency" IN (\'ILS\',\'USD\',\'EUR\',\'JOD\') AND ("note" IS NULL OR length("note") <= 500) AND "revision" > 0 AND (("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL) OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND length(btrim("voidReason")) BETWEEN 1 AND 500))',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'company_plan_assignments',
        columns: [
          col('actorId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('endsOn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('planVersionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('previousVersionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sequence', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('startsOn', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'company_plan_assignment_terms_83491711',
            '"sequence" > 0 AND "startsOn" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\' AND ("endsOn" IS NULL OR ("endsOn" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\' AND "endsOn" >= "startsOn")) AND length(btrim("reason")) BETWEEN 1 AND 500',
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'company_plan_assignments',
        constraint: 'company_plan_assignments_companyId_sequence_key',
        columns: ['companyId', 'sequence'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_limit_exceptions',
        index: 'company_limit_exceptions_companyId_createdAt_idx_5377e5d5',
        columns: ['companyId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_limit_exceptions',
        index: 'company_limit_exceptions_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_limit_exceptions',
        index: 'company_limit_exceptions_one_open_c1e96ad4',
        columns: ['companyId', 'limitKey'],
        extras: { where: '"removedAt" IS NULL', unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_payments',
        index: 'company_payments_companyId_createdAt_idx_5377e5d5',
        columns: ['companyId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_payments',
        index: 'company_payments_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_plan_assignments',
        index: 'company_plan_assignments_companyId_createdAt_idx_5377e5d5',
        columns: ['companyId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_plan_assignments',
        index: 'company_plan_assignments_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_plan_assignments',
        index: 'company_plan_assignments_planVersionId_idx_0ec5082e',
        columns: ['planVersionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'company_plan_assignments',
        index: 'company_plan_assignments_previousVersionId_idx_cdac8ee5',
        columns: ['previousVersionId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_limit_exceptions',
        foreignKey: {
          name: 'company_limit_exceptions_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_payments',
        foreignKey: {
          name: 'company_payments_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_plan_assignments',
        foreignKey: {
          name: 'company_plan_assignments_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_plan_assignments',
        foreignKey: {
          name: 'company_plan_assignments_planVersionId_fkey',
          columns: ['planVersionId'],
          references: { schema: 'public', table: 'platform_plan_versions', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'company_plan_assignments',
        foreignKey: {
          name: 'company_plan_assignments_previousVersionId_fkey',
          columns: ['previousVersionId'],
          references: { schema: 'public', table: 'platform_plan_versions', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      rawSql({
        id: 'data.company_plan_assignments.baseline',
        label: 'Record each company\'s current plan link as its first assignment (OD-57, OD-62)',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'company_plan_assignments' },
        },
        precheck: [],
        execute: [
          { description: 'insert one baseline assignment per company without history', sql: BASELINE_ASSIGNMENTS, params: [] },
        ],
        postcheck: [
          { description: 'ensure every company has history matching its current link', sql: BASELINE_READY, params: [] },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
