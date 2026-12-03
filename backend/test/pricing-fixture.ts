import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import type { PrismaService } from '../src/modules/prisma/prisma.service.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';

/**
 * Phase 4 PR-2: priced fixtures go through the company pricing service, which publishes the
 * plan versions and the merchant pricing version that quotes read. `who` must be the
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
  const pricing = new MerchantPricingService(new MerchantPricingRepository(new ParcelStore(prisma)));
  const { zone } = await pricing.saveZone(admin, { ...terms.zone, currency: 'ILS' });
  const { plan } = await pricing.savePlan(admin, { name: terms.plan, currency: 'ILS' });
  if (!plan) throw new Error('Expected a fixture plan');
  if (terms.tariff) await pricing.saveTariff(admin, plan.id, zone.id, { revision: plan.revision, ...terms.tariff });
  const merchant = await prisma.db.orm.public.Merchant.where({ companyId: who.orgId, id: merchantId }).first();
  if (!merchant) throw new Error('Expected a fixture merchant');
  await pricing.assignPlan(admin, merchantId, { planId: plan.id, revision: merchant.revision, discountAmount: terms.discountAmount ?? '0' });
  return { zoneId: zone.id, planId: plan.id };
}
