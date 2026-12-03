import 'temporal-polyfill/full/global';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity, requireDisposableAuthTestDatabase } from './auth-postgres.safety.js';

/** The backfill step of the PR-3 migration, read from its reviewed ops.json. */
function backfillStep() {
  const migrations = fileURLToPath(new URL('../migrations/app', import.meta.url));
  const directory = readdirSync(migrations).find((name) => name.endsWith('_phase4_merchant_versions'));
  if (!directory) throw new Error('Merchant versions migration package missing');
  const ops = JSON.parse(readFileSync(`${migrations}/${directory}/ops.json`, 'utf8')) as { id: string; execute: { sql: string }[] }[];
  const step = ops.find((op) => op.id === 'data.merchant_pricing_versions.pin_and_return_terms');
  if (!step) throw new Error('Merchant version backfill step missing');
  return step.execute.map((statement) => statement.sql);
}

// Uses migration-fixtures/08-phase4-plan-versions.sql, carried through PR-2 and PR-3.
describe('Phase 4 PR-3 merchant version backfill (no money change)', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    await prisma?.db.close();
  });
  it('pins each baseline version to v1 of its plan and copies the merchant return terms (failure fee 0)', async () => {
    const orm = prisma.db.orm.public;
    const expected = {
      'pv-merchant-standard': ['pv-plan-standard', 1000n, 'ON_MERCHANT_HANDOFF'],
      'pv-merchant-flat': null,
      'pv-merchant-jod': ['pv-plan-jod', 0n, 'ON_MERCHANT_HANDOFF'],
    } as const;
    for (const [merchantId, terms] of Object.entries(expected)) {
      const rows = await orm.MerchantPricingVersion.where({ merchantId }).all();
      if (!terms) {
        expect(rows, merchantId).toEqual([]);
        continue;
      }
      const v1 = await orm.PricingPlanVersion.where({ planId: terms[0], version: 1 }).first();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ planVersionId: v1?.id, returnFeeMinor: terms[1], returnFeePolicy: terms[2], failureFeeMinor: 0n, status: 'ACTIVE', legacyBaseline: true, legacyAssignment: false, revision: 1 });
    }
    // Flat merchant fees are unchanged.
    expect(await orm.Merchant.where({ id: 'pv-merchant-flat' }).first()).toMatchObject({ deliveryFeeMinor: 1800n, returnFeeMinor: 900n, serviceFeeMinor: 250n, revision: 2 });
    expect(await orm.Merchant.where({ id: 'pv-merchant-standard' }).first()).toMatchObject({ returnFeeMinor: 1000n, revision: 7 });
  });
  it('leaves no open changes and no unpinned version', async () => {
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    try {
      const rows = await db.query(`SELECT count(*)::int AS n FROM merchant_pricing_versions WHERE "planVersionId" IS NULL OR status NOT IN ('ACTIVE','SUPERSEDED')`);
      expect(rows.rows).toEqual([{ n: 0 }]);
    } finally {
      await db.end();
    }
  });
  it('is idempotent: rerunning the backfill changes nothing', async () => {
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    const snapshot = () => db.query(`SELECT id, "planVersionId", "returnFeeMinor"::text, "returnFeePolicy", "failureFeeMinor"::text, "legacyAssignment", revision FROM merchant_pricing_versions ORDER BY id`);
    try {
      await db.query('BEGIN');
      const before = await snapshot();
      for (const sql of backfillStep()) await db.query(sql);
      expect((await snapshot()).rows).toEqual(before.rows);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});
