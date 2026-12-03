import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import { MerchantPricingVersions } from '../src/modules/merchant-pricing/merchant-pricing-versions.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';
import { legacyQuote, type ReferenceOutcome } from './legacy-pricing-reference.js';

/**
 * Phase 4 PR-2: every pricing write publishes immutable versions. Until a plan is edited,
 * quotes priced from versions equal the configuration-table algorithm used before
 * versioning; since PR-3 (OD-108) merchants stay on their accepted plan version.
 */
describe('Phase 4 PR-2 plan versions on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const fixtureCompanies: string[] = [];
  let prisma: PrismaService;
  let pricing: MerchantPricingService;
  let repository: MerchantPricingRepository;
  let accept: (who: TokenPayload, merchantId: string, versionId: string) => Promise<void>;
  let actor: TokenPayload;
  let foreign: TokenPayload;

  async function identity(): Promise<TokenPayload> {
    const company = await prisma.Company.create({ name: 'Plan version fixture' });
    fixtureCompanies.push(company.id);
    const user = await prisma.User.create({
      companyId: company.id, fullName: 'Plan version admin', password: randomUUID(),
      email: `${randomUUID()}@example.invalid`, role: 'COMPANY_ADMIN', isActive: true, isEmailVerified: true,
    });
    return { sub: user.id, orgId: company.id, email: user.email ?? '', role: 'COMPANY_ADMIN' };
  }
  const zone = async (who: TokenPayload, name: string, baseFee: string) =>
    (await pricing.saveZone(who, { name, city: `${name} city`, baseFee, currency: 'ILS' })).zone;
  const plan = async (who: TokenPayload, name: string) => {
    const created = (await pricing.savePlan(who, { name, currency: 'ILS' })).plan;
    if (!created) throw new Error('Expected a plan');
    return created;
  };
  async function merchant(who: TokenPayload, planId: string, discountAmount = '0') {
    const row = await prisma.db.orm.public.Merchant.create({
      companyId: who.orgId, name: 'Version merchant', contactName: 'Owner', phone: '+970591234567',
      pickupAddress: 'Pickup', city: 'City', currency: 'ILS', deliveryFeeMinor: 1100n, returnFeeMinor: 500n,
      serviceFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
    const assigned = await pricing.assignPlan(who, row.id, { planId, revision: row.revision, discountAmount });
    await accept(who, row.id, assigned.versionId);
    return row.id;
  }
  const versions = (planId: string) =>
    prisma.db.orm.public.PricingPlanVersion.where({ planId }).orderBy((row) => row.version.asc()).all();
  const rows = async (versionId: string) =>
    (await prisma.db.orm.public.PricingPlanVersionTariff.where({ versionId }).all())
      .map(({ zoneId, feeSource, feeMinor, discountMinor, promotionDiscountMinor, promotionLabel }) => ({ zoneId, feeSource, feeMinor, discountMinor, promotionDiscountMinor, promotionLabel }))
      .sort((a, b) => a.zoneId.localeCompare(b.zoneId));
  async function versioned(who: TokenPayload, merchantId: string, zoneId: string, finalAmount: string): Promise<ReferenceOutcome> {
    try {
      const { snapshot, preview } = await pricing.quote(who.orgId, merchantId, zoneId, finalAmount);
      return {
        ok: true, pricingVersion: preview.pricingVersion, currency: snapshot.currency,
        baseDeliveryFeeMinor: snapshot.baseDeliveryFeeMinor, discountMinor: snapshot.discountMinor,
        promotionDiscountMinor: snapshot.promotionDiscountMinor, promotionLabel: preview.promotionLabel,
        deliveryFeeMinor: snapshot.deliveryFeeMinor, codMinor: snapshot.codMinor,
        expectedMerchantProceeds: preview.expectedMerchantProceeds,
      };
    } catch (error: unknown) {
      if (!(error instanceof HttpException)) throw error;
      return { ok: false, status: error.getStatus(), message: error.message };
    }
  }
  /** Quote amounts only (the pricingVersion token also binds zone and plan revisions). */
  async function amounts(who: TokenPayload, merchantIds: string[], zoneIds: string[]) {
    const result: unknown[] = [];
    for (const merchantId of merchantIds)
      for (const zoneId of zoneIds) {
        const outcome = await versioned(who, merchantId, zoneId, '150.00');
        result.push(outcome.ok ? { ...outcome, pricingVersion: '' } : outcome);
      }
    return result;
  }
  async function expectSameAsLegacy(who: TokenPayload, merchantIds: string[], zoneIds: string[]) {
    for (const merchantId of merchantIds)
      for (const zoneId of zoneIds)
        for (const finalAmount of ['0', '150.00'])
          {
            const after = await versioned(who, merchantId, zoneId, finalAmount);
            const before = await legacyQuote(prisma, who.orgId, merchantId, zoneId, finalAmount);
            // PR-3 binds the token to version ids; the amounts are compared exactly.
            expect(after.ok && before.ok ? { ...after, pricingVersion: '' } : after, `${merchantId} ${zoneId} ${finalAmount}`)
              .toEqual(after.ok && before.ok ? { ...before, pricingVersion: '' } : before);
          }
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    repository = new MerchantPricingRepository(new ParcelStore(prisma));
    pricing = new MerchantPricingService(repository);
    const versions = new MerchantPricingVersions(repository);
    // The merchant owner's acceptance (PR-3, OD-100), applied through the domain lifecycle.
    accept = (who, merchantId, versionId) =>
      prisma.db.transaction(async (tx) => {
        await repository.lockCompany(tx, who.orgId);
        const proposal = await tx.orm.public.MerchantPricingVersion.where({ companyId: who.orgId, id: versionId }).first();
        if (!proposal) throw new Error('Expected a pricing proposal');
        await versions.respond(tx, who.orgId, merchantId, versionId, proposal.revision, 'fixture-merchant-owner', 'ACCEPT');
      });
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    actor = await identity();
    foreign = await identity();
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        const orm = prisma.db.orm.public;
        for (const companyId of fixtureCompanies) {
          await deletePricingVersionRows(prisma, companyId);
          await orm.Merchant.where({ companyId }).deleteAll();
          await orm.PlanZoneTariff.where({ companyId }).deleteAll();
          await orm.MerchantPlan.where({ companyId }).deleteAll();
          await orm.DeliveryZone.where({ companyId }).deleteAll();
          await prisma.User.where({ companyId }).deleteAll();
          await deleteCompanySubscriptionRows(prisma, { id: companyId });
          await prisma.Company.where({ id: companyId }).delete();
        }
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });

  it('publishes v1 for a new plan at every zone base fee and a new version for each plan when a zone is added', async () => {
    const center = await zone(actor, 'Center', '15.00');
    const standard = await plan(actor, 'Standard');
    const [v1] = await versions(standard.id);
    expect(v1).toMatchObject({ version: 1, source: 'PLAN_CREATED', createdById: actor.sub, currency: 'ILS' });
    expect(await rows(v1.id)).toEqual([{ zoneId: center.id, feeSource: 'ZONE_BASE', feeMinor: 1500n, discountMinor: 0n, promotionDiscountMinor: 0n, promotionLabel: null }]);
    const north = await zone(actor, 'North', '25.50');
    const all = await versions(standard.id);
    expect(all.map((row) => [row.version, row.source])).toEqual([[1, 'PLAN_CREATED'], [2, 'ZONE_CREATED']]);
    expect((await rows(all[1].id)).map((row) => [row.zoneId, row.feeMinor])).toEqual([[center.id, 1500n], [north.id, 2550n]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    // v1 is unchanged.
    expect(await rows(v1.id)).toHaveLength(1);
  });
  it('publishes tariff and zone-fee changes as new versions, keeps old versions intact and keeps merchants on their accepted version (OD-108)', async () => {
    const center = await zone(actor, 'Center', '15.00');
    const north = await zone(actor, 'North', '25.00');
    const standard = await plan(actor, 'Standard');
    const other = await plan(actor, 'Other');
    const merchants = [await merchant(actor, standard.id, '1.00'), await merchant(actor, other.id)];
    await expectSameAsLegacy(actor, merchants, [center.id, north.id]);
    const priced = await amounts(actor, merchants, [center.id, north.id]);
    const before = await rows((await versions(standard.id)).at(-1)!.id);
    await pricing.saveTariff(actor, standard.id, center.id, { revision: 1, fee: '20.00', discount: '3.00', promotionDiscount: '2.00', promotionLabel: 'Launch' });
    const afterTariff = await versions(standard.id);
    expect(afterTariff.at(-1)).toMatchObject({ source: 'TARIFF_SAVED', createdById: actor.sub });
    expect(await rows(afterTariff.at(-2)!.id)).toEqual(before);
    expect((await rows(afterTariff.at(-1)!.id)).find((row) => row.zoneId === center.id)).toEqual({ zoneId: center.id, feeSource: 'TARIFF', feeMinor: 2000n, discountMinor: 300n, promotionDiscountMinor: 200n, promotionLabel: 'Launch' });
    expect(await amounts(actor, merchants, [center.id, north.id])).toEqual(priced);
    // A zone fee change follows base-fee rows only; the explicit tariff stays.
    const standardCount = (await versions(standard.id)).length, otherCount = (await versions(other.id)).length;
    await pricing.saveZone(actor, { name: 'Center', city: 'Center city', baseFee: '17.00', currency: 'ILS', revision: 1 }, center.id);
    expect(await versions(standard.id)).toHaveLength(standardCount);
    const otherVersions = await versions(other.id);
    expect(otherVersions).toHaveLength(otherCount + 1);
    expect(otherVersions.at(-1)).toMatchObject({ source: 'ZONE_FEE_CHANGED' });
    expect((await rows(otherVersions.at(-1)!.id)).find((row) => row.zoneId === center.id)?.feeMinor).toBe(1700n);
    expect(await amounts(actor, merchants, [center.id, north.id])).toEqual(priced);
    // Renaming a zone or a plan changes no price and publishes nothing.
    await pricing.saveZone(actor, { name: 'Centre', city: 'Center city', baseFee: '17.00', currency: 'ILS', revision: 2 }, center.id);
    await pricing.savePlan(actor, { name: 'Standard renamed', currency: 'ILS', revision: 2 }, standard.id);
    expect(await versions(standard.id)).toHaveLength(standardCount);
    expect(await versions(other.id)).toHaveLength(otherCount + 1);
    expect(await amounts(actor, merchants, [center.id, north.id])).toEqual(priced);
  });
  it('supersedes the merchant version when an assignment proposal is accepted and keeps exactly one ACTIVE', async () => {
    await zone(actor, 'Center', '15.00');
    const standard = await plan(actor, 'Standard');
    const other = await plan(actor, 'Other');
    const merchantId = await merchant(actor, standard.id, '2.00');
    const current = await prisma.db.orm.public.Merchant.where({ id: merchantId }).first();
    const assigned = await pricing.assignPlan(actor, merchantId, { planId: other.id, revision: current!.revision, discountAmount: '0.50' });
    // PR-3: an assignment is a proposal until the merchant accepts it.
    expect(assigned.status).toBe('PENDING_MERCHANT');
    await accept(actor, merchantId, assigned.versionId);
    const history = await prisma.db.orm.public.MerchantPricingVersion.where({ merchantId }).orderBy((row) => row.sequence.asc()).all();
    expect(history.map(({ sequence, planId, discountMinor, status, legacyBaseline, createdById }) => ({ sequence, planId, discountMinor, status, legacyBaseline, createdById }))).toEqual([
      { sequence: 1, planId: standard.id, discountMinor: 200n, status: 'SUPERSEDED', legacyBaseline: false, createdById: actor.sub },
      { sequence: 2, planId: other.id, discountMinor: 50n, status: 'ACTIVE', legacyBaseline: false, createdById: actor.sub },
    ]);
    expect(history[0].supersededAt).not.toBeNull();
    // The database itself refuses a second ACTIVE version.
    const [pinned] = await versions(standard.id);
    await expect(prisma.db.orm.public.MerchantPricingVersion.create({ companyId: actor.orgId, merchantId, sequence: 3, planId: standard.id, planVersionId: pinned.id, discountMinor: 0n, returnFeeMinor: 0n, returnFeePolicy: 'NONE', failureFeeMinor: 0n, legacyAssignment: true, createdById: actor.sub })).rejects.toThrow();
  });
  it('refuses to quote a merchant whose only pricing version still awaits its answer', async () => {
    const center = await zone(actor, 'Center', '15.00');
    const standard = await plan(actor, 'Standard');
    const row = await prisma.db.orm.public.Merchant.create({
      companyId: actor.orgId, name: 'Unanswered merchant', contactName: 'Owner', phone: '+970591234567',
      pickupAddress: 'Pickup', city: 'City', currency: 'ILS', deliveryFeeMinor: 1100n, returnFeeMinor: 500n,
      serviceFeeMinor: 0n, feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
    await pricing.assignPlan(actor, row.id, { planId: standard.id, revision: row.revision, discountAmount: '0' });
    expect(await versioned(actor, row.id, center.id, '150.00')).toMatchObject({ ok: false, status: 400 });
  });
  it('keeps versions company-scoped: no foreign plan, zone or merchant can be referenced', async () => {
    const mine = await zone(actor, 'Mine', '15.00');
    const theirs = await zone(foreign, 'Theirs', '15.00');
    const myPlan = await plan(actor, 'Mine');
    const theirPlan = await plan(foreign, 'Theirs');
    const merchantId = await merchant(actor, myPlan.id);
    expect((await rows((await versions(myPlan.id)).at(-1)!.id)).map((row) => row.zoneId)).toEqual([mine.id]);
    expect((await rows((await versions(theirPlan.id)).at(-1)!.id)).map((row) => row.zoneId)).toEqual([theirs.id]);
    const orm = prisma.db.orm.public;
    const [myVersion] = await versions(myPlan.id);
    await expect(orm.PricingPlanVersionTariff.create({ companyId: actor.orgId, versionId: myVersion.id, zoneId: theirs.id, feeSource: 'ZONE_BASE', feeMinor: 1n })).rejects.toThrow();
    await expect(orm.PricingPlanVersion.create({ companyId: actor.orgId, planId: theirPlan.id, version: 9, currency: 'ILS', source: 'PLAN_CREATED', createdById: actor.sub })).rejects.toThrow();
    await expect(orm.MerchantPricingVersion.create({ companyId: foreign.orgId, merchantId, sequence: 9, planId: theirPlan.id, discountMinor: 0n, status: 'SUPERSEDED', supersededAt: Temporal.Now.instant(), createdById: foreign.sub })).rejects.toThrow();
    expect(await versioned(actor, merchantId, theirs.id, '150.00')).toMatchObject({ ok: false, status: 404 });
  });
  it('serializes concurrent tariff saves: one new version, one stale-revision refusal', async () => {
    const center = await zone(actor, 'Center', '15.00');
    const standard = await plan(actor, 'Standard');
    const count = (await versions(standard.id)).length;
    const results = await Promise.allSettled([
      pricing.saveTariff(actor, standard.id, center.id, { revision: 1, fee: '18.00', discount: '0', promotionDiscount: '0' }),
      pricing.saveTariff(actor, standard.id, center.id, { revision: 1, fee: '19.00', discount: '0', promotionDiscount: '0' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({ status: 409 }) });
    const all = await versions(standard.id);
    expect(all).toHaveLength(count + 1);
    expect(all.map((row) => row.version)).toEqual(all.map((_, index) => index + 1));
  });
  it('numbers versions without gaps or duplicates under concurrent zone creation', async () => {
    const standard = await plan(actor, 'Standard');
    await Promise.all(['A', 'B', 'C'].map((name) => zone(actor, name, '10.00')));
    const all = await versions(standard.id);
    expect(all.map((row) => row.version)).toEqual([1, 2, 3, 4]);
    expect(await rows(all[3].id)).toHaveLength(3);
  });
});
