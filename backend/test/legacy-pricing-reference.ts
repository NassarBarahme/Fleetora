import { createHash } from 'node:crypto';
import { amount, money } from '../src/modules/parcels/parcel-domain.js';
import { calculateFinalInclusive } from '../src/modules/merchant-pricing/pricing-engine.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

/**
 * Frozen copy of the quote algorithm before Phase 4 PR-2 (commit 055efa46): explicit plan
 * zone tariff, otherwise the zone base fee; plan tariff discount plus the merchant discount;
 * the tariff promotion; and the same pricingVersion hash. It reads only the configuration
 * tables, which the versioning migration does not change, so it reproduces every quote as it
 * was before versioning. Test-only reference; never used by the product.
 */
export type ReferenceOutcome =
  | {
      ok: true;
      pricingVersion: string;
      currency: string;
      baseDeliveryFeeMinor: bigint;
      discountMinor: bigint;
      promotionDiscountMinor: bigint;
      promotionLabel: string | null;
      deliveryFeeMinor: bigint;
      codMinor: bigint;
      expectedMerchantProceeds: string;
    }
  | { ok: false; status: number; message: string };

const fail = (status: number, message: string): ReferenceOutcome => ({ ok: false, status, message });

export async function legacyQuote(
  prisma: PrismaService,
  companyId: string,
  merchantId: string,
  zoneId: string,
  finalCustomerAmount: string,
): Promise<ReferenceOutcome> {
  const orm = prisma.db.orm.public;
  const merchant = await orm.Merchant.where({ companyId, id: merchantId }).first();
  if (!merchant) return fail(404, 'Merchant not found');
  if (!merchant.active || !merchant.planId)
    return fail(400, 'An active merchant with a commercial plan is required');
  const zone = await orm.DeliveryZone.where({ companyId, id: zoneId }).first();
  if (!zone) return fail(404, 'Delivery zone not found');
  const plan = await orm.MerchantPlan.where({ companyId, id: merchant.planId }).first();
  if (!plan) return fail(404, 'Merchant plan not found');
  if (!zone.active || !plan.active)
    return fail(400, 'An active delivery zone and commercial plan are required');
  if (zone.currency !== plan.currency || merchant.currency !== plan.currency)
    return fail(400, 'Merchant, plan and delivery zone currencies must match');
  const tariff = await orm.PlanZoneTariff.where({ companyId, planId: plan.id, zoneId: zone.id }).first();
  const baseFeeMinor = tariff?.feeMinor ?? zone.baseFeeMinor;
  const discountMinor = (tariff?.discountMinor ?? 0n) + merchant.pricingDiscountMinor;
  const promotionDiscountMinor = tariff?.promotionDiscountMinor ?? 0n;
  let finalCustomerAmountMinor: bigint;
  try {
    finalCustomerAmountMinor = money(finalCustomerAmount, plan.currency);
  } catch (error: unknown) {
    return fail(400, error instanceof Error ? error.message : 'Invalid amount');
  }
  let priced: ReturnType<typeof calculateFinalInclusive>;
  try {
    priced = calculateFinalInclusive({ finalCustomerAmountMinor, baseFeeMinor, discountMinor, promotionDiscountMinor });
  } catch (error: unknown) {
    return fail(400, error instanceof Error ? error.message : 'Invalid pricing');
  }
  const pricingVersion = createHash('sha256')
    .update(
      JSON.stringify({
        companyId,
        merchantId,
        zoneId,
        planId: plan.id,
        merchantRevision: merchant.revision,
        zoneRevision: zone.revision,
        planRevision: plan.revision,
        currency: plan.currency,
        baseFee: baseFeeMinor.toString(),
        discount: discountMinor.toString(),
        promotionDiscount: promotionDiscountMinor.toString(),
        promotionLabel: tariff?.promotionLabel ?? null,
        finalCustomerAmount: priced.finalCustomerAmountMinor.toString(),
      }),
    )
    .digest('hex');
  return {
    ok: true,
    pricingVersion,
    currency: plan.currency,
    baseDeliveryFeeMinor: baseFeeMinor,
    discountMinor,
    promotionDiscountMinor,
    promotionLabel: tariff?.promotionLabel ?? null,
    deliveryFeeMinor: priced.deliveryFeeMinor,
    codMinor: priced.finalCustomerAmountMinor,
    expectedMerchantProceeds: amount(priced.expectedMerchantProceedsMinor, plan.currency),
  };
}
