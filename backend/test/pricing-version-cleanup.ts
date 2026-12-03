import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

/**
 * Phase 4: pricing versions and their events RESTRICT deletion of their merchants, plans and zones, so
 * test cleanups delete a fixture company's version rows explicitly first.
 * Test fixtures only; the product never deletes published versions.
 */
export async function deletePricingVersionRows(prisma: PrismaService | undefined, companyId: string) {
  if (!prisma) return;
  const orm = prisma.db.orm.public;
  await orm.MerchantPricingEvent.where({ companyId }).deleteAll();
  await orm.MerchantPricingVersion.where({ companyId }).deleteAll();
  await orm.PricingPlanVersionTariff.where({ companyId }).deleteAll();
  await orm.PricingPlanVersion.where({ companyId }).deleteAll();
  // OD-105 zone links RESTRICT zone deletion as well.
  await orm.DeliveryZoneLocality.where({ companyId }).deleteAll();
}
