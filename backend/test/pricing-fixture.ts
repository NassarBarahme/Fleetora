import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import { MerchantPricingVersions } from '../src/modules/merchant-pricing/merchant-pricing-versions.js';

/**
 * Phase 4: priced fixtures go through the company pricing service, which publishes the plan
 * versions and proposes the merchant pricing version that quotes read; the fixture merchant
 * then accepts the proposal (Phase 4 PR-3, OD-100) as its owner would. `who` must be the
 * persisted COMPANY_ADMIN of the merchant's company.
 */
export async function pricedFixture(
  prisma: PrismaService,
  who: TokenPayload,
  merchantId: string,
  terms: {
    zone: { name: string; city: string; baseFee: string };
    plan: string;
    tariff?: { fee: string; discount: string; promotionDiscount: string; promotionLabel?: string };
    discountAmount?: string;
  },
) {
  const admin: TokenPayload = { ...who, role: 'COMPANY_ADMIN' };
  const repository = new MerchantPricingRepository(new ParcelStore(prisma));
  const pricing = new MerchantPricingService(repository);
  const { zone } = await pricing.saveZone(admin, { ...terms.zone, currency: 'ILS' });
  const { plan } = await pricing.savePlan(admin, { name: terms.plan, currency: 'ILS' });
  if (!plan) throw new Error('Expected a fixture plan');
  if (terms.tariff) await pricing.saveTariff(admin, plan.id, zone.id, { revision: plan.revision, ...terms.tariff });
  const merchant = await prisma.db.orm.public.Merchant.where({ companyId: who.orgId, id: merchantId }).first();
  if (!merchant) throw new Error('Expected a fixture merchant');
  const assigned = await pricing.assignPlan(admin, merchantId, { planId: plan.id, revision: merchant.revision, discountAmount: terms.discountAmount ?? '0' });
  if (assigned.status === 'PENDING_MERCHANT' && merchant.activationStatus === 'ACTIVE')
    await acceptProposal(prisma, who.orgId, merchantId, assigned.versionId);
  return { zoneId: zone.id, planId: plan.id };
}

/** The fixture merchant owner's acceptance of a company proposal (Phase 4 PR-3, OD-100). */
export async function acceptProposal(prisma: PrismaService, companyId: string, merchantId: string, versionId: string) {
  const repository = new MerchantPricingRepository(new ParcelStore(prisma));
  const versions = new MerchantPricingVersions(repository);
  await prisma.db.transaction(async (tx) => {
    await repository.lockCompany(tx, companyId);
    const proposal = await tx.orm.public.MerchantPricingVersion.where({ companyId, id: versionId }).first();
    if (!proposal) throw new Error('Expected a fixture pricing proposal');
    await versions.respond(tx, companyId, merchantId, proposal.id, proposal.revision, 'fixture-merchant-owner', 'ACCEPT');
  });
}
