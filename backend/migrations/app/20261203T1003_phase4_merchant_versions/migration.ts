#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract';
import endContract from '../../snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract';
import startContract from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };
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

// Phase 4 PR-3 backfill (OD-106, OD-108; no money change). Existing merchant pricing versions
// are pinned to the plan version they are priced with today (ACTIVE: the plan's latest
// published version, exactly what PR-2 quotes use; SUPERSEDED: the latest version published
// before they were superseded). Their return terms are copied from the merchant's current
// flat return fee and policy, and the failure fee is 0 (never charged before). Versions that
// a company administrator assigned immediately in PR-2 are marked legacyAssignment.
// Idempotent: only rows still missing a value are updated.
const PIN_PLAN_VERSIONS = `UPDATE "public"."merchant_pricing_versions" mv
SET "planVersionId" = (
  SELECT v."id" FROM "public"."pricing_plan_versions" v
  WHERE v."planId" = mv."planId" AND v."companyId" = mv."companyId"
    AND (mv."supersededAt" IS NULL OR v."publishedAt" <= mv."supersededAt")
  ORDER BY v."version" DESC LIMIT 1)
WHERE mv."planVersionId" IS NULL`;
const RETURN_TERMS = `UPDATE "public"."merchant_pricing_versions" mv
SET "returnFeeMinor" = m."returnFeeMinor", "returnFeePolicy" = m."returnFeePolicy", "failureFeeMinor" = 0
FROM "public"."merchants" m
WHERE m."id" = mv."merchantId" AND m."companyId" = mv."companyId" AND mv."returnFeeMinor" IS NULL`;
const LEGACY_ASSIGNMENTS = `UPDATE "public"."merchant_pricing_versions"
SET "legacyAssignment" = true
WHERE NOT "legacyBaseline" AND NOT "legacyAssignment" AND "proposedAt" IS NULL AND NOT "initial" AND "status" IN ('ACTIVE','SUPERSEDED')`;
const BACKFILL_READY = `SELECT NOT EXISTS (SELECT 1 FROM "public"."merchant_pricing_versions"
  WHERE "planVersionId" IS NULL OR "returnFeeMinor" IS NULL OR "returnFeePolicy" IS NULL OR "failureFeeMinor" IS NULL) AS "result"`;

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_version_terms_162fb21c',
      }),
      this.createTable({
        schema: 'public',
        table: 'merchant_pricing_events',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actorId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('actorKind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('companyId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('details', 'json', { notNull: true, codecRef: { codecId: 'pg/json@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('merchantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('versionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'merchant_pricing_event_terms_2683758e',
            "\"action\" IN ('DRAFTED','DRAFT_EDITED','PROPOSED','ACCEPTED','REJECTED','WITHDRAWN','EXPIRED','SCHEDULED','ACTIVATED','SUPERSEDED') AND \"actorKind\" IN ('COMPANY','MERCHANT','SYSTEM') AND ((\"actorKind\" = 'SYSTEM') = (\"actorId\" IS NULL))",
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_plans',
        column: col('isDefault', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('activatedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('batchId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('effectiveOn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('expiresAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('failureFeeMinor', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('initial', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('legacyAssignment', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('note', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('planVersionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('proposedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('proposedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('rejectionReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('respondedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('respondedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('returnFeeMinor', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('returnFeePolicy', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('revision', 'int4', {
          notNull: true,
          default: lit(1),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('withdrawnAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'merchant_pricing_versions',
        column: col('withdrawnById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipments',
        column: col('merchantPricingVersionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shipments',
        column: col('pricingPlanVersionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      rawSql({
        id: 'data.merchant_pricing_versions.pin_and_return_terms',
        label: 'Pin existing merchant pricing versions and copy their current return terms (Phase 4 PR-3, OD-106, OD-108)',
        operationClass: 'additive',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'merchant_pricing_versions' },
        },
        precheck: [],
        execute: [
          { description: 'pin each version to the plan version it is priced with', sql: PIN_PLAN_VERSIONS, params: [] },
          { description: 'copy the current flat return terms into each version (failure fee 0)', sql: RETURN_TERMS, params: [] },
          { description: 'mark versions assigned before two-party approval', sql: LEGACY_ASSIGNMENTS, params: [] },
        ],
        postcheck: [
          { description: 'ensure every version is pinned and carries return terms', sql: BACKFILL_READY, params: [] },
        ],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_version_fees_1978d826',
        expression:
          '"planVersionId" IS NOT NULL AND "returnFeeMinor" IS NOT NULL AND "returnFeeMinor" >= 0 AND "returnFeePolicy" IN (\'NONE\',\'ON_MERCHANT_HANDOFF\') AND "failureFeeMinor" IS NOT NULL AND "failureFeeMinor" >= 0',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_version_lifecycle_dbd51e47',
        expression:
          '("status" IN (\'DRAFT\') OR "legacyBaseline" OR "legacyAssignment" OR "initial" OR ("proposedAt" IS NOT NULL AND "proposedById" IS NOT NULL AND "expiresAt" IS NOT NULL)) AND (("respondedAt" IS NULL) = ("respondedById" IS NULL)) AND (("withdrawnAt" IS NULL) = ("withdrawnById" IS NULL)) AND (("status" = \'WITHDRAWN\') = ("withdrawnAt" IS NOT NULL)) AND ("status" <> \'REJECTED\' OR "respondedAt" IS NOT NULL) AND ("status" NOT IN (\'SCHEDULED\',\'ACTIVE\',\'SUPERSEDED\') OR "legacyBaseline" OR "legacyAssignment" OR "respondedAt" IS NOT NULL)',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_version_terms_af657c44',
        expression:
          '"sequence" > 0 AND "revision" > 0 AND "discountType" IN (\'FIXED\') AND "discountMinor" >= 0 AND "status" IN (\'DRAFT\',\'PENDING_MERCHANT\',\'SCHEDULED\',\'ACTIVE\',\'SUPERSEDED\',\'REJECTED\',\'WITHDRAWN\',\'EXPIRED\') AND (("status" = \'SUPERSEDED\') = ("supersededAt" IS NOT NULL)) AND (NOT "legacyBaseline" OR "createdById" IS NULL) AND ("legacyBaseline" OR "createdById" IS NOT NULL) AND ("effectiveOn" IS NULL OR "effectiveOn" ~ \'^[0-9]{4}-[0-9]{2}-[0-9]{2}$\') AND ("note" IS NULL OR length("note") <= 500) AND ("rejectionReason" IS NULL OR length("rejectionReason") <= 500)',
      }),
      this.addUnique({
        schema: 'public',
        table: 'merchant_pricing_versions',
        constraint: 'merchant_pricing_versions_id_companyId_key',
        columns: ['id', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_plans',
        index: 'one_default_merchant_plan_per_company_0c2d34e8',
        columns: ['companyId'],
        extras: { where: '"isDefault"', unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_events',
        index: 'merchant_pricing_events_companyId_idx_33acc5ed',
        columns: ['companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_events',
        index: 'merchant_pricing_events_merchant_time_9089d594',
        columns: ['companyId', 'merchantId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_events',
        index: 'merchant_pricing_events_versionId_companyId_idx_0f7cc1bb',
        columns: ['versionId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_events',
        index: 'merchant_pricing_events_versionId_idx_ef8aa804',
        columns: ['versionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_companyId_batchId_idx_1d9ffbf3',
        columns: ['companyId', 'batchId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_companyId_status_idx_86f6fb02',
        columns: ['companyId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'merchant_pricing_versions_planVersionId_companyId_idx_877bb24b',
        columns: ['planVersionId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'merchant_pricing_versions',
        index: 'one_open_pricing_change_per_merchant_c905127f',
        columns: ['merchantId'],
        extras: { where: "\"status\" IN ('DRAFT','PENDING_MERCHANT','SCHEDULED')", unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'shipments',
        index: 'shipments_merchantPricingVersionId_companyId_idx_1dcaa082',
        columns: ['merchantPricingVersionId', 'companyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'shipments',
        index: 'shipments_pricingPlanVersionId_companyId_idx_1c68f7ca',
        columns: ['pricingPlanVersionId', 'companyId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_events',
        foreignKey: {
          name: 'merchant_pricing_events_companyId_fkey',
          columns: ['companyId'],
          references: { schema: 'public', table: 'companies', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_events',
        foreignKey: {
          name: 'merchant_pricing_events_versionId_companyId_fkey',
          columns: ['versionId', 'companyId'],
          references: {
            schema: 'public',
            table: 'merchant_pricing_versions',
            columns: ['id', 'companyId'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'merchant_pricing_versions',
        foreignKey: {
          name: 'merchant_pricing_versions_planVersionId_companyId_fkey',
          columns: ['planVersionId', 'companyId'],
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
        table: 'shipments',
        foreignKey: {
          name: 'shipments_merchantPricingVersionId_companyId_fkey',
          columns: ['merchantPricingVersionId', 'companyId'],
          references: {
            schema: 'public',
            table: 'merchant_pricing_versions',
            columns: ['id', 'companyId'],
          },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shipments',
        foreignKey: {
          name: 'shipments_pricingPlanVersionId_companyId_fkey',
          columns: ['pricingPlanVersionId', 'companyId'],
          references: {
            schema: 'public',
            table: 'pricing_plan_versions',
            columns: ['id', 'companyId'],
          },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
