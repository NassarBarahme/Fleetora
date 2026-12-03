import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { COMPANY_APPROVALS } from './company-policy.js';
import type { LimitKey } from '../platform-plans/subscription-policy.js';
import {
  USAGE_OF_LIMIT,
  countUsageOf,
  readEffectiveLimits,
} from '../platform-plans/company-usage.counter.js';

/**
 * OD-82: the one place that answers whether a company may perform an operation.
 *
 * Every company-scoped write, read wrapper and session check declares the
 * operation it performs. Call sites keep their established denial response
 * (status code and message) by mapping the returned decision themselves; the
 * access decision never throws, so no response changes when a check moves
 * here. Plan limits (OD-87) throw their own 409 from `enforcePlanLimit`.
 */
export const COMPANY_OPERATIONS = [
  // Creations that plan limits (OD-17, BR-050) will count.
  'parcel.create',
  'merchant.create',
  'driver.create',
  'staff.invite',
  'staff.accept',
  'driver.activate',
  // OD-17: completion of in-flight parcels, COD, custody and settlements.
  'inflight',
  // OD-97: named company writes (formerly `write.other`), each classified for READ_ONLY.
  'parcel.edit',
  'parcel.cancel',
  'parcel.request',
  'pickup',
  'finance.correction',
  'driver.location',
  'driver.suspension',
  'vehicle.assign',
  'pricing.expire',
  'access.revoke',
  'company.admin.accept',
  'onboarding.dismiss',
  'driver.invite',
  'merchant.invite',
  'merchant.accept',
  'merchant.employee.edit',
  'parcel.import.preview',
  'pricing.respond',
  'pricing.configure',
  'merchant.edit',
  'driver.edit',
  'staff.role',
  'staff.reactivate',
  'vehicle.edit',
  'warehouse.edit',
  'company.profile',
  'company.headquarters',
  // Any other company write; denied in READ_ONLY until classified (OD-97).
  'write.other',
  // Company-scoped reads.
  'read',
  // The HTTP guard's company approval check for every non-exempt endpoint.
  'request',
  // Authenticated company user session; PENDING/REJECTED may reach the status page (OD-16).
  'session',
  // Authenticated driver session; drivers operate only for approved companies.
  'driver.session',
  // Sign-in, refresh and session context: only security suspension blocks (OD-16).
  'sign-in',
] as const;
export type CompanyOperation = (typeof COMPANY_OPERATIONS)[number];

export type CompanyAccessState = {
  suspended: boolean;
  approvalStatus?: string;
  accessVersion?: number;
};
export type CompanyAccessDenial =
  | 'MISSING'
  | 'SUSPENDED'
  | 'NOT_APPROVED'
  | 'STALE_VERSION';
export type CompanyAccessDecision =
  | { allowed: true }
  | { allowed: false; reason: CompanyAccessDenial };

const ALLOWED: CompanyAccessDecision = { allowed: true };
const deny = (reason: CompanyAccessDenial): CompanyAccessDecision => ({
  allowed: false,
  reason,
});

/** Approval requirement per operation; suspension is checked separately. */
export function companyApprovalAllows(
  approvalStatus: string | undefined,
  operation: CompanyOperation,
): boolean {
  if (operation === 'sign-in') return true;
  if (operation === 'session')
    return COMPANY_APPROVALS.some((status) => status === approvalStatus);
  return approvalStatus === 'ACTIVE';
}

/**
 * Decides from persisted company state. Pass `tokenVersion` (the signed
 * company access version) for every authenticated session (OD-83); omit it
 * only where no session exists yet: sign-in and invitation acceptance.
 *
 * Step 3 (OD-17 expiry, grace and read-only) extends this decision: the
 * subscription phase joins the state, and after grace only `inflight`, `read`
 * and session operations stay allowed.
 */
export function decideCompanyAccess(
  company: CompanyAccessState | null | undefined,
  operation: CompanyOperation,
  tokenVersion?: number,
): CompanyAccessDecision {
  if (!company) return deny('MISSING');
  if (company.suspended) return deny('SUSPENDED');
  if (!companyApprovalAllows(company.approvalStatus, operation))
    return deny('NOT_APPROVED');
  if (tokenVersion !== undefined && company.accessVersion !== tokenVersion)
    return deny('STALE_VERSION');
  return ALLOWED;
}

type CompanyTransaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];

/**
 * Takes the company row lock. `update` serializes writers with company
 * lifecycle changes (suspension takes the same lock); `share` pins the state
 * for a consistent multi-read snapshot.
 */
export async function lockCompany(
  prisma: PrismaService,
  tx: CompanyTransaction,
  companyId: string,
  mode: 'update' | 'share' = 'update',
): Promise<void> {
  await tx.execute(
    mode === 'update'
      ? prisma.db.raw
          .sql`SELECT "id" FROM "companies" WHERE "id"=${companyId} FOR UPDATE`
          .affectedCount()
          .build()
      : prisma.db.raw
          .sql`SELECT "id" FROM "companies" WHERE "id"=${companyId} FOR SHARE`
          .affectedCount()
          .build(),
  );
}

/** Reads the access-relevant company state inside the caller's transaction. */
export function readCompanyAccess(tx: CompanyTransaction, companyId: string) {
  return tx.orm.public.Company.where({ id: companyId })
    .select('id', 'suspended', 'approvalStatus', 'accessVersion')
    .first();
}

/**
 * Locks the company, reads its state in the same transaction and decides.
 * The caller maps a denial to its established response.
 *
 * Plan limits (OD-87) are checked by `enforcePlanLimit` after the caller has
 * verified its actor, in the same transaction and under this lock.
 */
export async function enterCompany(
  prisma: PrismaService,
  tx: CompanyTransaction,
  companyId: string,
  operation: CompanyOperation,
  options: { lock?: 'update' | 'share'; tokenVersion?: number } = {},
) {
  await lockCompany(prisma, tx, companyId, options.lock ?? 'update');
  const company = await readCompanyAccess(tx, companyId);
  return {
    company,
    decision: decideCompanyAccess(company, operation, options.tokenVersion),
  };
}

/** OD-87: the plan limit each creation operation consumes; other operations consume none. */
export const PLAN_LIMIT_OF: Partial<Record<CompanyOperation, LimitKey>> = {
  'parcel.create': 'maxParcelsPerMonth',
  'merchant.create': 'maxMerchants',
  'driver.create': 'maxDrivers',
  // OD-88: invitation gives early feedback against active staff; acceptance enforces.
  'staff.invite': 'maxStaffUsers',
  'staff.accept': 'maxStaffUsers',
};

export const PLAN_LIMIT_REACHED = 'PLAN_LIMIT_REACHED';
/** OD-91: merchant users never see the company's plan, limits or usage. */
export const MERCHANT_PLAN_LIMIT_MESSAGE =
  'The company cannot accept new parcels right now — please contact the company';
const LIMIT_LABELS: Record<LimitKey, string> = {
  maxDrivers: 'drivers',
  maxStaffUsers: 'staff users',
  maxMerchants: 'merchants',
  maxParcelsPerMonth: 'parcels this month',
};

/**
 * OD-17/OD-90: creation above the effective limit is refused with 409 and a
 * stable code. It is a conflict with the plan, never an authentication
 * failure, so it never signs the user out (OD-61).
 */
export class PlanLimitReachedException extends ConflictException {
  constructor(
    limit: LimitKey,
    used: number,
    max: number,
    audience: 'company' | 'merchant',
  ) {
    super(
      audience === 'merchant'
        ? { message: MERCHANT_PLAN_LIMIT_MESSAGE, code: PLAN_LIMIT_REACHED }
        : {
            message: `Your company has reached its plan limit for ${LIMIT_LABELS[limit]} (${used} of ${max}). Contact the Fleetora platform team to change the plan.`,
            code: PLAN_LIMIT_REACHED,
            details: { limit, used, max },
          },
    );
  }
}

/**
 * OD-17/OD-87: refuses a creation of `quantity` records that would take usage
 * above the effective limit (OD-66), counted with the usage tab's definitions
 * (OD-69..OD-72). Callers must hold the company row lock (`enterCompany` or
 * `lockCompany`) in `tx`, so concurrent creations serialize on it. Unlimited
 * limits (Legacy, OD-17) never count or block; a downgrade below current usage
 * blocks new records and deletes nothing.
 */
export async function enforcePlanLimit(
  prisma: PrismaService,
  tx: CompanyTransaction,
  companyId: string,
  limit: LimitKey,
  options: { quantity?: number; audience?: 'company' | 'merchant' } = {},
): Promise<void> {
  const usage = await readPlanUsage(prisma, tx, companyId, limit);
  if (usage && usage.used + (options.quantity ?? 1) > usage.max)
    throw new PlanLimitReachedException(limit, usage.used, usage.max, options.audience ?? 'company');
}

/**
 * OD-87: current usage against an effective limit, or null when the limit is
 * unlimited (nothing is counted then). Same lock requirement as `enforcePlanLimit`.
 */
export async function readPlanUsage(
  prisma: PrismaService,
  tx: CompanyTransaction,
  companyId: string,
  limit: LimitKey,
): Promise<{ used: number; max: number } | null> {
  const max = (await readEffectiveLimits(tx, companyId))[limit];
  if (max === null) return null;
  return { used: await countUsageOf(prisma.db, tx, companyId, USAGE_OF_LIMIT[limit]), max };
}

/** Applies `enforcePlanLimit` for a creation operation; a no-op for every other operation. */
export async function enforceOperationLimit(
  prisma: PrismaService,
  tx: CompanyTransaction,
  companyId: string,
  operation: CompanyOperation,
): Promise<void> {
  const limit = PLAN_LIMIT_OF[operation];
  if (limit) await enforcePlanLimit(prisma, tx, companyId, limit);
}
