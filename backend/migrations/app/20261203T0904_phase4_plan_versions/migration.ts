#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/b49126e4fb70d5e21a17c982c275c7625559a99d63317db4d090b5294ecd4407/contract';
import startContract from '../../snapshots/b49126e4fb70d5e21a17c982c275c7625559a99d63317db4d090b5294ecd4407/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract';
import endContract from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };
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

// Phase 4 PR-2 baseline (OD-01, OD-106): v1 of every existing merchant pricing plan copies
// its explicit zone tariffs and, for every other company zone of the plan currency, the zone
// base fee in force now; every merchant that has a plan receives one ACTIVE legacyBaseline
// version with its plan and fixed discount. Quotes stay identical to the minor unit.
// Merchants without a plan, flat merchant fees, plans, zones and tariffs are not changed.
// Idempotent: a rerun adds no version and never adds rows to an already published version.
const PLAN_V1 = `INSERT INTO "public"."pricing_plan_versions" ("id","companyId","planId","version","currency","source","createdById","publishedAt")
SELECT gen_random_uuid()::text, p."companyId", p."id", 1, p."currency", 'BASELINE', NULL, now()
FROM "public"."merchant_plans" p
WHERE NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_versions" v WHERE v."planId" = p."id" AND v."companyId" = p."companyId")`;
const PLAN_V1_TARIFFS = `INSERT INTO "public"."pricing_plan_version_tariffs" ("id","companyId","versionId","zoneId","feeSource","feeMinor","discountMinor","promotionDiscountMinor","promotionLabel")
SELECT gen_random_uuid()::text, v."companyId", v."id", z."id",
  CASE WHEN t."id" IS NULL THEN 'ZONE_BASE' ELSE 'TARIFF' END,
  COALESCE(t."feeMinor", z."baseFeeMinor"), COALESCE(t."discountMinor", 0), COALESCE(t."promotionDiscountMinor", 0), t."promotionLabel"
FROM "public"."pricing_plan_versions" v
JOIN "public"."delivery_zones" z ON z."companyId" = v."companyId" AND z."currency" = v."currency"
LEFT JOIN "public"."plan_zone_tariffs" t ON t."companyId" = v."companyId" AND t."planId" = v."planId" AND t."zoneId" = z."id"
WHERE v."source" = 'BASELINE' AND v."version" = 1
  AND NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_version_tariffs" x WHERE x."versionId" = v."id")
  AND NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_versions" later WHERE later."planId" = v."planId" AND later."companyId" = v."companyId" AND later."version" > 1)`;
const MERCHANT_BASELINE = `INSERT INTO "public"."merchant_pricing_versions" ("id","companyId","merchantId","sequence","planId","discountType","discountMinor","status","legacyBaseline","effectiveFrom","createdById","createdAt","supersededAt")
SELECT gen_random_uuid()::text, m."companyId", m."id", 1, m."planId", 'FIXED', m."pricingDiscountMinor", 'ACTIVE', true, now(), NULL, now(), NULL
FROM "public"."merchants" m
WHERE m."planId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "public"."merchant_pricing_versions" x WHERE x."merchantId" = m."id")`;
const BASELINE_READY = `SELECT NOT EXISTS (SELECT 1 FROM "public"."merchant_plans" p WHERE NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_versions" v WHERE v."planId" = p."id" AND v."companyId" = p."companyId"))
  AND NOT EXISTS (SELECT 1 FROM "public"."merchants" m WHERE m."planId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."merchant_pricing_versions" x WHERE x."merchantId" = m."id" AND x."companyId" = m."companyId" AND x."status" = 'ACTIVE' AND x."planId" = m."planId" AND x."discountMinor" = m."pricingDiscountMinor"))
  AND NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_versions" v JOIN "public"."delivery_zones" z ON z."companyId" = v."companyId" AND z."currency" = v."currency" AND z."createdAt" <= v."publishedAt"
    WHERE v."source" = 'BASELINE' AND NOT EXISTS (SELECT 1 FROM "public"."pricing_plan_version_tariffs" x WHERE x."versionId" = v."id" AND x."zoneId" = z."id")) AS "result"`;


export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'merchant_pricing_versions',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('discountMinor', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('discountType', 'text', {
            notNull: true,
            default: lit('FIXED'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('effectiveFrom', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('legacyBaseline', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('merchantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('planId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sequence', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('ACTIVE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('supersededAt', 'timestamptz', {
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'merchant_pricing_version_terms_162fb21c',
            '"sequence" > 0 AND "discountType" IN (\'FIXED\') AND "discountMinor" >= 0 AND "status" IN (\'ACTIVE\',\'SUPERSEDED\') AND (("status" = \'ACTIVE\') = ("supersededAt" IS NULL)) AND (NOT "legacyBaseline" OR "createdById" IS NULL) AND ("legacyBaseline" OR "createdById" IS NOT NULL)',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('discountMinor', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('feeMinor', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('feeSource', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('promotionDiscountMinor', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('promotionLabel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('versionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('zoneId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'pricing_plan_version_tariff_amounts_bda0e715',
            '"feeSource" IN (\'TARIFF\',\'ZONE_BASE\') AND "feeMinor" >= 0 AND "discountMinor" >= 0 AND "promotionDiscountMinor" >= 0 AND "feeMinor" >= "discountMinor"+"promotionDiscountMinor" AND ("promotionDiscountMinor" = 0 OR ("promotionLabel" IS NOT NULL AND length(trim("promotionLabel")) > 0)) AND ("feeSource" = \'TARIFF\' OR ("discountMinor" = 0 AND "promotionDiscountMinor" = 0 AND "promotionLabel" IS NULL))',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'pricing_plan_versions',
        columns: [
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('currency', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('planId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('publishedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('source', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('version', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'pricing_plan_version_terms_b255c242',
            "\"version\" > 0 AND \"currency\" IN ('ILS','USD','EUR','JOD') AND \"source\" IN ('BASELINE','PLAN_CREATED','ZONE_CREATED','ZONE_FEE_CHANGED','TARIFF_SAVED') AND ((\"source\" = 'BASELINE') = (\"createdById\" IS NULL))",
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_versions_merchantId_sequence_companyId_key',
        columns: ['merchantId', 'sequence', 'companyId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        constraint: 'pricing_plan_version_tariffs_versionId_zoneId_companyId_key',
        columns: ['versionId', 'zoneId', 'companyId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'pricing_plan_versions',
        constraint: 'pricing_plan_versions_id_companyId_key',
        columns: ['id', 'companyId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'pricing_plan_versions',
        constraint: 'pricing_plan_versions_planId_version_companyId_key',
        columns: ['planId', 'version', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_companyId_planId_idx_7d0fb357',
        columns: ['companyId', 'planId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_merchantId_companyId_idx_dee0f13b',
        columns: ['merchantId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_planId_companyId_idx_dce66228',
        columns: ['planId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'one_active_pricing_version_per_merchant_a7817eaa',
        columns: ['merchantId'],
        extras: { where: '"status" = \'ACTIVE\'', unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        index: 'pricing_plan_version_tariffs_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        index: 'pricing_plan_version_tariffs_companyId_zoneId_idx_40e49cac',
        columns: ['companyId', 'zoneId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        index: 'pricing_plan_version_tariffs_versionId_companyId_idx_0f7cc1bb',
        columns: ['versionId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        index: 'pricing_plan_version_tariffs_zoneId_companyId_idx_6b7b0a4d',
        columns: ['zoneId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_versions',
        index: 'pricing_plan_versions_companyId_currency_idx_00c76a95',
        columns: ['companyId', 'currency'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_versions',
        index: 'pricing_plan_versions_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_versions',
        index: 'pricing_plan_versions_companyId_planId_idx_7d0fb357',
        columns: ['companyId', 'planId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'pricing_plan_versions',
        index: 'pricing_plan_versions_planId_companyId_idx_dce66228',
        columns: ['planId', 'companyId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_versions',
        foreignKey: {
          name: 'merchant_pricing_versions_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_versions',
        foreignKey: {
          name: 'merchant_pricing_versions_merchantId_companyId_fkey',
          columns: ['merchantId', 'companyId'],
          references: { schema: 'public', table: 'merchants', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_versions',
        foreignKey: {
          name: 'merchant_pricing_versions_planId_companyId_fkey',
          columns: ['planId', 'companyId'],
          references: { schema: 'public', table: 'merchant_plans', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        foreignKey: {
          name: 'pricing_plan_version_tariffs_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        foreignKey: {
          name: 'pricing_plan_version_tariffs_versionId_companyId_fkey',
          columns: ['versionId', 'companyId'],
          references: {
            schema: 'public',
            table: 'pricing_plan_versions',
            columns: ['id', 'companyId'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_version_tariffs',
        foreignKey: {
          name: 'pricing_plan_version_tariffs_zoneId_companyId_fkey',
          columns: ['zoneId', 'companyId'],
          references: { schema: 'public', table: 'delivery_zones', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_versions',
        foreignKey: {
          name: 'pricing_plan_versions_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_versions',
        foreignKey: {
          name: 'pricing_plan_versions_planId_companyId_fkey',
          columns: ['planId', 'companyId'],
          references: { schema: 'public', table: 'merchant_plans', columns: ['id', 'companyId'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'pricing_plan_versions',
        foreignKey: {
          name: 'pricing_plan_versions_companyId_currency_fkey',
          columns: ['companyId', 'currency'],
          references: { schema: 'public', table: 'companies', columns: ['id', 'currency'] },
          onDelete: 'restrict',
        },
      }),
      rawSql({
        id: 'data.pricing_versions.baseline',
        label: 'Publish v1 of every merchant pricing plan and a legacy baseline version per planned merchant (Phase 4 PR-2)',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'pricing_plan_versions' },
        },
        precheck: [],
        execute: [
          { description: 'publish v1 of every plan without a version', sql: PLAN_V1, params: [] },
          { description: 'copy explicit tariffs and zone base fees into each unpublished baseline v1', sql: PLAN_V1_TARIFFS, params: [] },
          { description: 'create one ACTIVE legacy baseline version for every merchant with a plan', sql: MERCHANT_BASELINE, params: [] },
        ],
        postcheck: [
          { description: 'ensure every plan, zone fee and planned merchant is versioned', sql: BASELINE_READY, params: [] },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
