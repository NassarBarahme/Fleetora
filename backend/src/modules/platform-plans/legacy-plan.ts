import { ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEGACY_PLAN_KEY } from './platform-plan-policy.js';
import { subscriptionToday } from './subscription-policy.js';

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

export const INITIAL_ASSIGNMENT_REASON = 'Initial plan link (OD-57)';

/**
 * OD-57/OD-62: a company linked to a plan version outside an explicit assignment (signup,
 * platform creation, approval of an unlinked company) records that link as its next
 * assignment, so Company.platformPlanVersionId always equals the latest assignment.
 * Call it in the same transaction that sets the link, after the company row exists.
 */
export async function recordPlanLink(
  tx: Transaction,
  companyId: string,
  versionId: string,
  actorId: string | null,
) {
  const [latest] = await tx.orm.public.CompanyPlanAssignment.where({ companyId })
    .orderBy((a) => a.sequence.desc())
    .limit(1)
    .all();
  if (latest?.planVersionId === versionId) return;
  await tx.orm.public.CompanyPlanAssignment.create({
    companyId,
    sequence: (latest?.sequence ?? 0) + 1,
    planVersionId: versionId,
    previousVersionId: latest?.planVersionId ?? null,
    startsOn: subscriptionToday(),
    endsOn: null,
    reason: INITIAL_ASSIGNMENT_REASON,
    actorId,
  });
}
