import { NotFoundException } from '@nestjs/common';
import { amount } from '../parcels/parcel-domain.js';
import type { MerchantTransaction } from './merchant-access.repository.js';

/**
 * OD-13 (BR-002, BR-093), owner decision Q11: the agreement a merchant OWNER accepts is a
 * snapshot of the merchant's current commercial terms, including the initial pricing version
 * (Phase 4, OD-104) that acceptance approves.
 */
export type MerchantAgreementTerms = {
  merchantRevision: number;
  currency: string;
  plan: { id: string; name: string; revision: number } | null;
  deliveryFee: string;
  returnFee: string;
  serviceFee: string;
  pricingDiscount: string;
  feePayer: string;
  returnFeePolicy: string;
  /** OD-104: the initial pricing version approved by accepting this agreement, if any. */
  pricingVersion: {
    id: string;
    revision: number;
    planName: string;
    planVersion: number;
    discount: string;
    returnFee: string;
    returnFeePolicy: string;
    failureFee: string;
  } | null;
};

export async function merchantAgreementTerms(
  tx: MerchantTransaction,
  merchantId: string,
  companyId: string,
): Promise<MerchantAgreementTerms> {
  const merchant = await tx.orm.public.Merchant.where({
    id: merchantId,
    companyId,
  }).first();
  if (!merchant) throw new NotFoundException('Merchant not found');
  const plan = merchant.planId
    ? await tx.orm.public.MerchantPlan.where({
        id: merchant.planId,
        companyId,
      })
        .select('id', 'name', 'revision')
        .first()
    : null;
  const initial = await tx.orm.public.MerchantPricingVersion.where({
    companyId,
    merchantId,
    status: 'PENDING_MERCHANT',
    initial: true,
  }).first();
  const initialPlan = initial
    ? await tx.orm.public.MerchantPlan.where({ companyId, id: initial.planId }).select('name').first()
    : null;
  const initialPlanVersion = initial?.planVersionId
    ? await tx.orm.public.PricingPlanVersion.where({ companyId, id: initial.planVersionId }).select('version').first()
    : null;
  const pricingVersion =
    initial && initialPlan && initialPlanVersion && initial.returnFeeMinor !== null && initial.returnFeePolicy !== null && initial.failureFeeMinor !== null
      ? {
          id: initial.id,
          revision: initial.revision,
          planName: initialPlan.name,
          planVersion: initialPlanVersion.version,
          discount: amount(initial.discountMinor, merchant.currency),
          returnFee: amount(initial.returnFeeMinor, merchant.currency),
          returnFeePolicy: initial.returnFeePolicy,
          failureFee: amount(initial.failureFeeMinor, merchant.currency),
        }
      : null;
  return {
    pricingVersion,
    merchantRevision: merchant.revision,
    currency: merchant.currency,
    plan: plan ? { id: plan.id, name: plan.name, revision: plan.revision } : null,
    deliveryFee: amount(merchant.deliveryFeeMinor, merchant.currency),
    returnFee: amount(merchant.returnFeeMinor, merchant.currency),
    serviceFee: amount(merchant.serviceFeeMinor, merchant.currency),
    pricingDiscount: amount(merchant.pricingDiscountMinor, merchant.currency),
    feePayer: merchant.feePayer,
    returnFeePolicy: merchant.returnFeePolicy,
  };
}
