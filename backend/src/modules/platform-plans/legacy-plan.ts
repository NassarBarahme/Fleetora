import { ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEGACY_PLAN_KEY } from './platform-plan-policy.js';

type Transaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];

/**
 * OD-57: until plan assignment exists, new companies are linked to Legacy v1.
 * The catalogue migration creates Legacy; its absence is a deployment fault, not a default.
 */
export async function legacyPlanVersionId(tx: Transaction) {
  const plan = await tx.orm.public.PlatformPlan.where({
    systemKey: LEGACY_PLAN_KEY,
  }).first();
  const version =
    plan?.status === 'ACTIVE'
      ? await tx.orm.public.PlatformPlanVersion.where({
          planId: plan.id,
          version: 1,
        }).first()
      : null;
  if (!version)
    throw new ServiceUnavailableException(
      'Platform plan catalogue is not initialized',
    );
  return version.id;
}
