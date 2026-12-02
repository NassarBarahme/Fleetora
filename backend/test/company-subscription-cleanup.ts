import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

/**
 * OD-62/OD-67: plan assignments, limit exceptions and payments RESTRICT company deletion,
 * so test cleanups delete a fixture company's subscription rows explicitly first.
 * Test fixtures only; the product never deletes companies or these records.
 */
export async function deleteCompanySubscriptionRows(
  prisma: PrismaService | undefined,
  where: { id: string } | { name: string },
) {
  if (!prisma) return;
  const orm = prisma.db.orm.public;
  for (const company of await orm.Company.where(where).all()) {
    await orm.CompanyPlanAssignment.where({ companyId: company.id }).deleteAll();
    await orm.CompanyLimitException.where({ companyId: company.id }).deleteAll();
    await orm.CompanyPayment.where({ companyId: company.id }).deleteAll();
  }
}
