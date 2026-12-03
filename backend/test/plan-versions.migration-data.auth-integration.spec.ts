import 'temporal-polyfill/full/global';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HttpException } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';
import { legacyQuote, type ReferenceOutcome } from './legacy-pricing-reference.js';

const COMPANIES = { 'pv-company-ils': ['0', '150.00', '12345678901.99', '0.01'], 'pv-company-jod': ['0', '7.125', '99999999999.999', '0.001'] } as const;
const MERCHANTS = ['pv-merchant-standard', 'pv-merchant-free', 'pv-merchant-flat', 'pv-merchant-retired', 'pv-merchant-paused', 'pv-merchant-big-discount', 'pv-merchant-pending', 'pv-merchant-jod', 'pv-merchant-jod-flat'];
const ZONES = ['pv-zone-center', 'pv-zone-north', 'pv-zone-free', 'pv-zone-closed', 'pv-zone-jod'];

/** The baseline data step of the plan-versions migration, read from its reviewed ops.json. */
function baselineStep() {
  const migrations = fileURLToPath(new URL('../migrations/app', import.meta.url));
  const directory = readdirSync(migrations).find((name) => name.endsWith('_phase4_plan_versions'));
  if (!directory) throw new Error('Plan versions migration package missing');
  const ops = JSON.parse(readFileSync(`${migrations}/${directory}/ops.json`, 'utf8')) as { id: string; execute: { sql: string }[] }[];
  const step = ops.find((op) => op.id === 'data.pricing_versions.baseline');
  if (!step) throw new Error('Pricing baseline data step missing');
  return step.execute.map((statement) => statement.sql);
}

// Asserts the outcome of migration-fixtures/08-phase4-plan-versions.sql after the full chain.
describe('Phase 4 PR-2 plan-version baseline migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  let pricing: MerchantPricingService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    pricing = new MerchantPricingService(new MerchantPricingRepository(new ParcelStore(prisma)));
  });
  afterAll(async () => {
    await prisma?.db.close();
  });

  async function versioned(companyId: string, merchantId: string, zoneId: string, finalAmount: string): Promise<ReferenceOutcome> {
    try {
      const { snapshot, preview } = await pricing.quote(companyId, merchantId, zoneId, finalAmount);
      return {
        ok: true,
        pricingVersion: preview.pricingVersion,
        currency: snapshot.currency,
        baseDeliveryFeeMinor: snapshot.baseDeliveryFeeMinor,
        discountMinor: snapshot.discountMinor,
        promotionDiscountMinor: snapshot.promotionDiscountMinor,
        promotionLabel: preview.promotionLabel,
        deliveryFeeMinor: snapshot.deliveryFeeMinor,
        codMinor: snapshot.codMinor,
        expectedMerchantProceeds: preview.expectedMerchantProceeds,
      };
    } catch (error: unknown) {
      if (!(error instanceof HttpException)) throw error;
      return { ok: false, status: error.getStatus(), message: error.message };
    }
  }

  it('proves every merchant x zone x amount quote is identical to the pre-versioning quote in BigInt minor units after the PR-2 and PR-3 migrations', async () => {
    let compared = 0, priced = 0;
    for (const [companyId, amounts] of Object.entries(COMPANIES))
      for (const merchantId of MERCHANTS)
        for (const zoneId of ZONES)
          for (const finalAmount of amounts) {
            const before = await legacyQuote(prisma, companyId, merchantId, zoneId, finalAmount);
            const after = await versioned(companyId, merchantId, zoneId, finalAmount);
            // Phase 4 PR-3 binds the pricingVersion token to the merchant and plan version ids
            // (stale tokens are refused once at deploy); every amount stays identical.
            if (before.ok && after.ok) {
              expect(after.pricingVersion).toMatch(/^[a-f0-9]{64}$/);
              expect({ ...after, pricingVersion: '' }, `${companyId} ${merchantId} ${zoneId} ${finalAmount}`).toEqual({ ...before, pricingVersion: '' });
            } else expect(after, `${companyId} ${merchantId} ${zoneId} ${finalAmount}`).toEqual(before);
            compared += 1;
            if (before.ok) priced += 1;
          }
    expect(compared).toBe(2 * MERCHANTS.length * ZONES.length * 4);
    // The fixture exercises real prices, not only refusals.
    expect(priced).toBeGreaterThanOrEqual(30);
  });
  it('pins representative amounts exactly', async () => {
    const standard = await versioned('pv-company-ils', 'pv-merchant-standard', 'pv-zone-center', '150.00');
    expect(standard).toMatchObject({ ok: true, baseDeliveryFeeMinor: 2000n, discountMinor: 400n, promotionDiscountMinor: 200n, deliveryFeeMinor: 1400n, codMinor: 15000n, promotionLabel: 'Ramadan offer', expectedMerchantProceeds: '136.00' });
    expect(await versioned('pv-company-ils', 'pv-merchant-standard', 'pv-zone-north', '150.00')).toMatchObject({ ok: true, baseDeliveryFeeMinor: 2500n, discountMinor: 100n, deliveryFeeMinor: 2400n });
    expect(await versioned('pv-company-ils', 'pv-merchant-free', 'pv-zone-north', '0.01')).toMatchObject({ ok: true, deliveryFeeMinor: 0n, codMinor: 1n });
    expect(await versioned('pv-company-ils', 'pv-merchant-big-discount', 'pv-zone-free', '150.00')).toMatchObject({ ok: false, status: 400 });
    expect(await versioned('pv-company-jod', 'pv-merchant-jod', 'pv-zone-jod', '99999999999.999')).toMatchObject({ ok: true, baseDeliveryFeeMinor: 3125n, discountMinor: 375n, deliveryFeeMinor: 2750n, codMinor: 99999999999999n });
    // Another company's zone stays not found.
    expect(await versioned('pv-company-ils', 'pv-merchant-standard', 'pv-zone-jod', '150.00')).toMatchObject({ ok: false, status: 404 });
  });
  it('publishes v1 of every plan with explicit tariffs and zone base fees, and leaves configuration untouched', async () => {
    const orm = prisma.db.orm.public;
    for (const planId of ['pv-plan-standard', 'pv-plan-free', 'pv-plan-retired', 'pv-plan-empty', 'pv-plan-jod']) {
      const versions = await orm.PricingPlanVersion.where({ planId }).all();
      expect(versions, planId).toHaveLength(1);
      expect(versions[0]).toMatchObject({ version: 1, source: 'BASELINE', createdById: null });
    }
    const v1 = (await orm.PricingPlanVersion.where({ planId: 'pv-plan-standard' }).first())!;
    const rows = await orm.PricingPlanVersionTariff.where({ versionId: v1.id }).orderBy((row) => row.zoneId.asc()).all();
    expect(rows.map(({ zoneId, feeSource, feeMinor, discountMinor, promotionDiscountMinor, promotionLabel }) => ({ zoneId, feeSource, feeMinor, discountMinor, promotionDiscountMinor, promotionLabel }))).toEqual([
      { zoneId: 'pv-zone-center', feeSource: 'TARIFF', feeMinor: 2000n, discountMinor: 300n, promotionDiscountMinor: 200n, promotionLabel: 'Ramadan offer' },
      { zoneId: 'pv-zone-closed', feeSource: 'TARIFF', feeMinor: 1700n, discountMinor: 0n, promotionDiscountMinor: 0n, promotionLabel: null },
      { zoneId: 'pv-zone-free', feeSource: 'TARIFF', feeMinor: 999n, discountMinor: 0n, promotionDiscountMinor: 0n, promotionLabel: null },
      { zoneId: 'pv-zone-north', feeSource: 'ZONE_BASE', feeMinor: 2500n, discountMinor: 0n, promotionDiscountMinor: 0n, promotionLabel: null },
    ]);
    // A JOD plan never receives ILS zones (one currency per company, OD-02).
    const jod = (await orm.PricingPlanVersion.where({ planId: 'pv-plan-jod' }).first())!;
    expect((await orm.PricingPlanVersionTariff.where({ versionId: jod.id }).all()).map((row) => row.zoneId)).toEqual(['pv-zone-jod']);
    // Configuration rows keep their values and revisions.
    expect(await orm.MerchantPlan.where({ id: 'pv-plan-standard' }).first()).toMatchObject({ revision: 5, active: true });
    expect(await orm.DeliveryZone.where({ id: 'pv-zone-center' }).first()).toMatchObject({ revision: 3, baseFeeMinor: 1500n });
    expect(await orm.PlanZoneTariff.where({ id: 'pv-tariff-center' }).first()).toMatchObject({ feeMinor: 2000n, discountMinor: 300n, promotionDiscountMinor: 200n });
  });
  it('gives each merchant with a plan one ACTIVE legacy baseline version and leaves flat fees and plan-less merchants alone', async () => {
    const orm = prisma.db.orm.public;
    const planned = { 'pv-merchant-standard': ['pv-plan-standard', 100n], 'pv-merchant-free': ['pv-plan-free', 0n], 'pv-merchant-retired': ['pv-plan-retired', 0n], 'pv-merchant-paused': ['pv-plan-standard', 0n], 'pv-merchant-big-discount': ['pv-plan-standard', 1500n], 'pv-merchant-pending': ['pv-plan-empty', 50n], 'pv-merchant-jod': ['pv-plan-jod', 250n] } as const;
    for (const [merchantId, [planId, discountMinor]] of Object.entries(planned)) {
      const versions = await orm.MerchantPricingVersion.where({ merchantId }).all();
      expect(versions, merchantId).toHaveLength(1);
      expect(versions[0]).toMatchObject({ sequence: 1, planId, discountType: 'FIXED', discountMinor, status: 'ACTIVE', legacyBaseline: true, createdById: null, supersededAt: null });
    }
    for (const merchantId of ['pv-merchant-flat', 'pv-merchant-jod-flat'])
      expect(await orm.MerchantPricingVersion.where({ merchantId }).all()).toEqual([]);
    expect(await orm.Merchant.where({ id: 'pv-merchant-flat' }).first()).toMatchObject({ planId: null, deliveryFeeMinor: 1800n, returnFeeMinor: 900n, serviceFeeMinor: 250n, feePayer: 'CUSTOMER', revision: 2 });
    expect(await orm.Merchant.where({ id: 'pv-merchant-standard' }).first()).toMatchObject({ deliveryFeeMinor: 1500n, returnFeeMinor: 1000n, pricingDiscountMinor: 100n, revision: 7 });
  });
  it('is idempotent: rerunning the baseline adds no version and changes no published row', async () => {
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    const snapshot = () => db.query(`SELECT 'plan' AS kind, id, "planId" AS owner, version::text AS detail FROM pricing_plan_versions
      UNION ALL SELECT 'tariff', id, "versionId", "zoneId" || ':' || "feeMinor" || ':' || "discountMinor" || ':' || "promotionDiscountMinor" FROM pricing_plan_version_tariffs
      UNION ALL SELECT 'merchant', id, "merchantId", status || ':' || "discountMinor" FROM merchant_pricing_versions ORDER BY 1, 2`);
    try {
      await db.query('BEGIN');
      const before = await snapshot();
      for (const sql of baselineStep()) await db.query(sql);
      expect((await snapshot()).rows).toEqual(before.rows);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});
