import type { PrismaService } from '../prisma/prisma.service.js';
import { COMPANY_APPROVALS } from './company-policy.js';

/**
 * OD-82: the one place that answers whether a company may perform an operation.
 *
 * Every company-scoped write, read wrapper and session check declares the
 * operation it performs. Call sites keep their established denial response
 * (status code and message) by mapping the returned decision themselves; the
 * gate never throws, so no response changes when a check moves here.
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
  // Any other company write.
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
 * Step 2 (OD-17 plan limits, OD-66 effective limits, OD-69..OD-72 counts)
 * plugs in here: for an allowed creation operation, count usage and compare it
 * with the effective limit while this company row lock is held, so concurrent
 * creations cannot both pass the last free seat.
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
