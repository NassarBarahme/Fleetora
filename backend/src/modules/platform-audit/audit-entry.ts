import { statusTransition, type Status, type StatusAction } from '../companies/company-history.js';

/**
 * BR-053 / OD-80: one platform audit read model over platform_access_events, company_access_events and
 * platform_plan_events. Only platform-team and system actions; stored details are mapped to typed,
 * human-readable fields here and never returned raw. Identifiers leave only as link/filter values
 * (actor.id, company.id), never inside `details`.
 */
export const AUDIT_TYPES = ['COMPANY_STATUS', 'COMPANY_SETUP', 'SUBSCRIPTION', 'EXCEPTIONS', 'PAYMENTS', 'PLANS', 'TEAM', 'SETTINGS'] as const;
export type AuditType = (typeof AUDIT_TYPES)[number];

const ACTIONS = {
  COMPANY_STATUS: ['COMPANY_APPROVED', 'COMPANY_REJECTED', 'COMPANY_SUSPENDED', 'COMPANY_REACTIVATED'],
  COMPANY_SETUP: ['COMPANY_CREATED', 'COMPANY_ADMIN_INVITED', 'COMPANY_ADMIN_INVITATION_REVOKED'],
  SUBSCRIPTION: ['PLAN_ASSIGNED'],
  EXCEPTIONS: ['LIMIT_EXCEPTION_ADDED', 'LIMIT_EXCEPTION_REMOVED'],
  PAYMENTS: ['PAYMENT_RECORDED', 'PAYMENT_VOIDED'],
  PLANS: ['PLAN_CREATED', 'PLAN_VERSIONED', 'PLAN_ARCHIVED'],
  TEAM: ['PLATFORM_INVITATION_ISSUED', 'PLATFORM_INVITATION_ACCEPTED', 'PLATFORM_INVITATION_REVOKED', 'PLATFORM_STAFF_CHANGED', 'PLATFORM_BOOTSTRAP_ISSUED'],
  // OD-96: platform-wide settings changes (amends OD-80).
  SETTINGS: ['GRACE_DAYS_CHANGED'],
} as const satisfies Record<AuditType, readonly string[]>;
export type AuditAction = (typeof ACTIONS)[AuditType][number];
/** Which source table records each type (used to keep the SQL union narrow). */
export const SOURCE_TYPES = {
  platform: ['TEAM', 'SETTINGS'],
  company: ['COMPANY_STATUS', 'COMPANY_SETUP', 'SUBSCRIPTION', 'EXCEPTIONS', 'PAYMENTS'],
  plan: ['PLANS'],
} as const satisfies Record<AuditRow['source'], readonly AuditType[]>;

export function auditActions(type: AuditType): readonly AuditAction[] {
  return ACTIONS[type];
}
export function sourceActions(source: AuditRow['source']): AuditAction[] {
  return SOURCE_TYPES[source].flatMap((type) => [...ACTIONS[type]]);
}
function typeOf(source: AuditRow['source'], action: string): { type: AuditType; action: AuditAction } | null {
  for (const type of SOURCE_TYPES[source]) {
    const match = ACTIONS[type].find((candidate) => candidate === action);
    if (match) return { type, action: match };
  }
  return null;
}

export type AuditRow = {
  source: 'platform' | 'company' | 'plan';
  action: string;
  at: string;
  actorId: string | null;
  companyId: string | null;
  planId: string | null;
  subjectId: string | null;
  details: unknown;
};
export type PlanLabel = { nameAr: string; nameEn: string; version: number };
const LIMIT_KEYS = ['maxDrivers', 'maxStaffUsers', 'maxMerchants', 'maxParcelsPerMonth'] as const;
type LimitKey = (typeof LIMIT_KEYS)[number];
export type AuditLookups = {
  users: Map<string, string>;
  companies: Map<string, string>;
  /** platform_plan_versions by id. */
  versions: Map<string, PlanLabel>;
  /** platform_plan_versions by `${planId}:${version}`. */
  planVersions: Map<string, PlanLabel>;
  /** platform_invitations email by id. */
  invitations: Map<string, string>;
  /** company_plan_assignments by `${companyId}:${sequence}`. */
  assignments: Map<string, { reason: string }>;
  exceptions: Map<string, { reason: string; value: number | null; limitKey: string }>;
  payments: Map<string, { periodFrom: string; periodTo: string; amount: string; currency: string; note: string | null }>;
};
export const emptyLookups = (): AuditLookups => ({
  users: new Map(), companies: new Map(), versions: new Map(), planVersions: new Map(),
  invitations: new Map(), assignments: new Map(), exceptions: new Map(), payments: new Map(),
});

export type AuditDetails = {
  status?: { from: Status | null; to: Status };
  plan?: PlanLabel | null;
  previousPlan?: PlanLabel | null;
  period?: { from: string; to: string | null };
  /** value: null = unlimited; absent = not recorded. */
  limit?: { key: LimitKey; value?: number | null };
  until?: string | null;
  payment?: { amount: string; currency: string; note: string | null };
  member?: { name: string | null; email: string | null };
  active?: boolean;
  /** OD-96: grace length change in whole days. */
  graceDays?: { from: number; to: number };
};
export type AuditEntry = {
  at: string;
  type: AuditType;
  action: AuditAction;
  actor: { id: string; name: string | null } | null;
  company: { id: string; name: string | null } | null;
  reason: string | null;
  details: AuditDetails;
};

function field(details: unknown, key: string): unknown {
  return details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>)[key] : undefined;
}
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);
const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const whole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) ? value : null);
const limitKey = (value: unknown): LimitKey | null => LIMIT_KEYS.find((key) => key === value) ?? null;
const lookup = <T>(map: Map<string, T>, key: unknown) => (typeof key === 'string' ? map.get(key) ?? null : null);

function details(row: AuditRow, action: AuditAction, lookups: AuditLookups): { details: AuditDetails; reason: string | null } {
  const d = row.details;
  switch (action) {
    case 'COMPANY_APPROVED':
    case 'COMPANY_REJECTED':
    case 'COMPANY_SUSPENDED':
    case 'COMPANY_REACTIVATED':
    case 'COMPANY_CREATED':
      return { details: { status: statusTransition(action satisfies StatusAction, d) }, reason: text(field(d, 'reason')) };
    case 'COMPANY_ADMIN_INVITED':
    case 'COMPANY_ADMIN_INVITATION_REVOKED':
      return { details: {}, reason: null };
    case 'PLAN_ASSIGNED': {
      const startsOn = day(field(d, 'startsOn'));
      const sequence = whole(field(d, 'sequence'));
      return {
        details: {
          previousPlan: lookup(lookups.versions, field(d, 'fromVersionId')),
          plan: lookup(lookups.versions, field(d, 'toVersionId')),
          ...(startsOn ? { period: { from: startsOn, to: day(field(d, 'endsOn')) } } : {}),
        },
        reason: row.companyId && sequence !== null ? lookups.assignments.get(`${row.companyId}:${sequence}`)?.reason ?? null : null,
      };
    }
    case 'LIMIT_EXCEPTION_ADDED':
    case 'LIMIT_EXCEPTION_REMOVED': {
      const stored = lookup(lookups.exceptions, field(d, 'exceptionId'));
      const key = limitKey(field(d, 'limitKey')) ?? limitKey(stored?.limitKey);
      const added = action === 'LIMIT_EXCEPTION_ADDED';
      // value null = unlimited; an unknown value (old or sparse rows) is left out rather than guessed.
      const value = added ? field(d, 'value') : stored ? stored.value : undefined;
      const limit = key ? (value === null || typeof value === 'number' ? { key, value } : { key }) : null;
      return {
        details: { ...(limit ? { limit } : {}), ...(added ? { until: day(field(d, 'endsOn')) } : {}) },
        reason: added ? stored?.reason ?? null : null,
      };
    }
    case 'PAYMENT_RECORDED':
    case 'PAYMENT_VOIDED': {
      const stored = lookup(lookups.payments, field(d, 'paymentId'));
      const from = day(field(d, 'periodFrom')) ?? stored?.periodFrom ?? null;
      const amount = text(field(d, 'amount')) ?? stored?.amount ?? null;
      const currency = text(field(d, 'currency')) ?? stored?.currency ?? null;
      return {
        details: {
          ...(amount && currency ? { payment: { amount, currency, note: stored?.note ?? null } } : {}),
          ...(from ? { period: { from, to: day(field(d, 'periodTo')) ?? stored?.periodTo ?? null } } : {}),
        },
        reason: action === 'PAYMENT_VOIDED' ? text(field(d, 'reason')) : null,
      };
    }
    case 'PLAN_CREATED':
    case 'PLAN_VERSIONED':
    case 'PLAN_ARCHIVED': {
      const version = whole(field(d, 'version'));
      return { details: { plan: row.planId && version !== null ? lookups.planVersions.get(`${row.planId}:${version}`) ?? null : null }, reason: null };
    }
    case 'PLATFORM_INVITATION_ISSUED':
    case 'PLATFORM_INVITATION_REVOKED':
    case 'PLATFORM_BOOTSTRAP_ISSUED':
      return { details: { member: { name: null, email: lookup(lookups.invitations, row.subjectId) } }, reason: null };
    case 'PLATFORM_INVITATION_ACCEPTED':
      return { details: { member: { name: lookup(lookups.users, row.subjectId), email: null } }, reason: null };
    case 'GRACE_DAYS_CHANGED': {
      const from = whole(field(d, 'from'));
      const to = whole(field(d, 'to'));
      return { details: from !== null && to !== null ? { graceDays: { from, to } } : {}, reason: null };
    }
    case 'PLATFORM_STAFF_CHANGED': {
      const active = field(d, 'active');
      return {
        details: { member: { name: lookup(lookups.users, row.subjectId), email: null }, ...(typeof active === 'boolean' ? { active } : {}) },
        reason: null,
      };
    }
  }
}

/** One stored event → one audit entry; null for actions outside the platform log (OD-80). */
export function auditEntry(row: AuditRow, lookups: AuditLookups): AuditEntry | null {
  const kind = typeOf(row.source, row.action);
  if (!kind) return null;
  return {
    at: row.at,
    type: kind.type,
    action: kind.action,
    actor: row.actorId ? { id: row.actorId, name: lookups.users.get(row.actorId) ?? null } : null,
    company: row.companyId ? { id: row.companyId, name: lookups.companies.get(row.companyId) ?? null } : null,
    ...details(row, kind.action, lookups),
  };
}
