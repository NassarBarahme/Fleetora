import { describe, expect, it } from 'vitest';
import { AUDIT_TYPES, auditActions, auditEntry, emptyLookups, type AuditLookups, type AuditRow } from './audit-entry.js';

const UUID = /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i;
const ids = {
  owner: '11111111-1111-4111-8111-111111111111',
  company: '22222222-2222-4222-8222-222222222222',
  basic: '33333333-3333-4333-8333-333333333333',
  legacy: '44444444-4444-4444-8444-444444444444',
  plan: '55555555-5555-4555-8555-555555555555',
  exception: '66666666-6666-4666-8666-666666666666',
  payment: '77777777-7777-4777-8777-777777777777',
  invitation: '88888888-8888-4888-8888-888888888888',
  member: '99999999-9999-4999-8999-999999999999',
};
const lookups: AuditLookups = {
  ...emptyLookups(),
  users: new Map([[ids.owner, 'Platform Owner'], [ids.member, 'Rana Staff']]),
  companies: new Map([[ids.company, 'Al-Quds Express']]),
  versions: new Map([
    [ids.basic, { nameAr: 'الأساسية', nameEn: 'Basic', version: 2 }],
    [ids.legacy, { nameAr: 'القديمة', nameEn: 'Legacy', version: 1 }],
  ]),
  planVersions: new Map([[`${ids.plan}:3`, { nameAr: 'الاحترافية', nameEn: 'Pro', version: 3 }]]),
  invitations: new Map([[ids.invitation, 'new.admin@fleetora.test']]),
  assignments: new Map([[`${ids.company}:2`, { reason: 'Annual renewal' }]]),
  exceptions: new Map([[ids.exception, { reason: 'Ramadan peak', value: 12, limitKey: 'maxDrivers' }]]),
  payments: new Map([[ids.payment, { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '150.250', currency: 'JOD', note: 'Bank transfer' }]]),
};
const row = (source: AuditRow['source'], action: string, details: Record<string, unknown>, extra: Partial<AuditRow> = {}): AuditRow => ({
  source, action, at: '2026-12-02T08:00:00.000Z', actorId: ids.owner,
  companyId: source === 'company' ? ids.company : null, planId: source === 'plan' ? ids.plan : null,
  subjectId: null, details, ...extra,
});

describe('BR-053/OD-80 platform audit entries are human-readable and typed', () => {
  it('maps company status changes with from → to and the reason', () => {
    const entry = auditEntry(row('company', 'COMPANY_SUSPENDED', { previousStatus: 'ACTIVE', previousSuspended: false, approvalStatus: 'ACTIVE', suspended: true, reason: 'Security review' }), lookups);
    expect(entry).toEqual({
      at: '2026-12-02T08:00:00.000Z', type: 'COMPANY_STATUS', action: 'COMPANY_SUSPENDED',
      actor: { id: ids.owner, name: 'Platform Owner' }, company: { id: ids.company, name: 'Al-Quds Express' },
      reason: 'Security review', details: { status: { from: 'ACTIVE', to: 'SUSPENDED' } },
    });
    expect(auditEntry(row('company', 'COMPANY_REACTIVATED', { previousStatus: 'ACTIVE', previousSuspended: true }), lookups)?.details.status).toEqual({ from: 'SUSPENDED', to: 'ACTIVE' });
  });
  it('maps company setup without exposing the primary admin identifier', () => {
    const created = auditEntry(row('company', 'COMPANY_CREATED', { primaryAdminId: ids.member }), lookups);
    expect(created).toMatchObject({ type: 'COMPANY_SETUP', details: { status: { from: null, to: 'ACTIVE' } } });
    expect(auditEntry(row('company', 'COMPANY_ADMIN_INVITED', {}), lookups)).toMatchObject({ type: 'COMPANY_SETUP', details: {} });
    expect(auditEntry(row('company', 'COMPANY_ADMIN_INVITATION_REVOKED', {}), lookups)).toMatchObject({ type: 'COMPANY_SETUP', action: 'COMPANY_ADMIN_INVITATION_REVOKED', details: {}, reason: null });
  });
  it('maps a plan assignment to plan names, period and the assignment reason', () => {
    const entry = auditEntry(row('company', 'PLAN_ASSIGNED', { sequence: 2, fromVersionId: ids.legacy, toVersionId: ids.basic, startsOn: '2026-12-01', endsOn: '2027-11-30' }), lookups);
    expect(entry).toMatchObject({
      type: 'SUBSCRIPTION', reason: 'Annual renewal',
      details: { previousPlan: { nameEn: 'Legacy', version: 1 }, plan: { nameEn: 'Basic', version: 2 }, period: { from: '2026-12-01', to: '2027-11-30' } },
    });
  });
  it('maps limit exceptions and payments with their values', () => {
    expect(auditEntry(row('company', 'LIMIT_EXCEPTION_ADDED', { exceptionId: ids.exception, limitKey: 'maxDrivers', value: 12, endsOn: '2027-03-31' }), lookups))
      .toMatchObject({ type: 'EXCEPTIONS', reason: 'Ramadan peak', details: { limit: { key: 'maxDrivers', value: 12 }, until: '2027-03-31' } });
    expect(auditEntry(row('company', 'LIMIT_EXCEPTION_ADDED', { exceptionId: ids.exception, limitKey: 'maxMerchants', value: null, endsOn: null }), lookups)?.details)
      .toEqual({ limit: { key: 'maxMerchants', value: null }, until: null });
    expect(auditEntry(row('company', 'LIMIT_EXCEPTION_REMOVED', { exceptionId: ids.exception, limitKey: 'maxDrivers' }), lookups))
      .toMatchObject({ type: 'EXCEPTIONS', reason: null, details: { limit: { key: 'maxDrivers', value: 12 } } });
    expect(auditEntry(row('company', 'PAYMENT_RECORDED', { paymentId: ids.payment, periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '150.250', currency: 'JOD' }), lookups))
      .toMatchObject({ type: 'PAYMENTS', reason: null, details: { payment: { amount: '150.250', currency: 'JOD', note: 'Bank transfer' }, period: { from: '2026-12-01', to: '2026-12-31' } } });
    expect(auditEntry(row('company', 'PAYMENT_VOIDED', { paymentId: ids.payment, reason: 'Duplicate entry' }), lookups))
      .toMatchObject({ type: 'PAYMENTS', reason: 'Duplicate entry', details: { payment: { amount: '150.250', currency: 'JOD' }, period: { from: '2026-12-01', to: '2026-12-31' } } });
  });
  it('maps catalogue events to the plan name and version', () => {
    for (const action of ['PLAN_CREATED', 'PLAN_VERSIONED', 'PLAN_ARCHIVED'])
      expect(auditEntry(row('plan', action, { version: 3, revision: 1, previousVersionId: ids.basic }), lookups))
        .toMatchObject({ type: 'PLANS', action, company: null, details: { plan: { nameEn: 'Pro', version: 3 } } });
  });
  it('maps team access events to the member name or invitation email; bootstrap has the System actor', () => {
    expect(auditEntry(row('platform', 'PLATFORM_INVITATION_ISSUED', {}, { subjectId: ids.invitation }), lookups))
      .toMatchObject({ type: 'TEAM', details: { member: { name: null, email: 'new.admin@fleetora.test' } } });
    expect(auditEntry(row('platform', 'PLATFORM_INVITATION_REVOKED', {}, { subjectId: ids.invitation }), lookups)?.details.member?.email).toBe('new.admin@fleetora.test');
    expect(auditEntry(row('platform', 'PLATFORM_INVITATION_ACCEPTED', {}, { subjectId: ids.member, actorId: ids.member }), lookups))
      .toMatchObject({ actor: { name: 'Rana Staff' }, details: { member: { name: 'Rana Staff', email: null } } });
    expect(auditEntry(row('platform', 'PLATFORM_STAFF_CHANGED', { active: false }, { subjectId: ids.member }), lookups))
      .toMatchObject({ details: { member: { name: 'Rana Staff', email: null }, active: false } });
    expect(auditEntry(row('platform', 'PLATFORM_BOOTSTRAP_ISSUED', {}, { subjectId: ids.invitation, actorId: null }), lookups))
      .toMatchObject({ type: 'TEAM', actor: null, details: { member: { email: 'new.admin@fleetora.test' } } });
  });
  it('never carries raw details, internal identifiers (other than link targets) or unknown actions', () => {
    const entries = [
      auditEntry(row('company', 'PLAN_ASSIGNED', { sequence: 2, fromVersionId: ids.legacy, toVersionId: ids.basic, startsOn: '2026-12-01', endsOn: null }), lookups),
      auditEntry(row('company', 'COMPANY_CREATED', { primaryAdminId: ids.member }), lookups),
      auditEntry(row('company', 'PAYMENT_VOIDED', { paymentId: ids.payment, reason: 'x' }), lookups),
      auditEntry(row('platform', 'PLATFORM_INVITATION_ISSUED', {}, { subjectId: ids.invitation }), lookups),
    ];
    for (const entry of entries) {
      const { actor, company, ...rest } = entry!;
      expect(JSON.stringify(rest)).not.toMatch(UUID);
      expect(JSON.stringify(entry)).not.toMatch(/OD-\d|tokenHash|primaryAdminId|exceptionId|paymentId|VersionId/);
      expect([actor?.id, company?.id].filter(Boolean).every((id) => id === ids.owner || id === ids.company)).toBe(true);
    }
    expect(auditEntry(row('company', 'COMPANY_PROFILE_CHANGED', {}), lookups)).toBeNull();
    expect(auditEntry(row('platform', 'SOMETHING_ELSE', {}), lookups)).toBeNull();
  });
  it('tolerates sparse or malformed stored details without inventing values', () => {
    expect(auditEntry(row('company', 'LIMIT_EXCEPTION_REMOVED', { limitKey: 'nope' }), emptyLookups())?.details).toEqual({});
    expect(auditEntry(row('company', 'LIMIT_EXCEPTION_REMOVED', { limitKey: 'maxMerchants' }), emptyLookups())?.details).toEqual({ limit: { key: 'maxMerchants' } });
    expect(auditEntry(row('company', 'PLAN_ASSIGNED', 'broken' as unknown as Record<string, unknown>), emptyLookups()))
      .toMatchObject({ reason: null, details: { previousPlan: null, plan: null } });
    expect(auditEntry(row('company', 'COMPANY_APPROVED', {}, { companyId: ids.company }), emptyLookups())?.company).toEqual({ id: ids.company, name: null });
  });
  it('OD-96 maps a grace length change to Settings with from → to and no company', () => {
    expect(auditEntry(row('platform', 'GRACE_DAYS_CHANGED', { from: 7, to: 14 }), emptyLookups()))
      .toMatchObject({ type: 'SETTINGS', action: 'GRACE_DAYS_CHANGED', company: null, reason: null, details: { graceDays: { from: 7, to: 14 } } });
    expect(auditEntry(row('platform', 'GRACE_DAYS_CHANGED', { from: 'x' }), emptyLookups())?.details).toEqual({});
  });
  it('groups every recorded platform action into exactly one filter type', () => {
    const all = AUDIT_TYPES.flatMap((type) => auditActions(type));
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([
      'COMPANY_ADMIN_INVITATION_REVOKED', 'COMPANY_ADMIN_INVITED', 'COMPANY_APPROVED', 'COMPANY_CREATED', 'COMPANY_REACTIVATED', 'COMPANY_REJECTED', 'COMPANY_SUSPENDED',
      'GRACE_DAYS_CHANGED',
      'LIMIT_EXCEPTION_ADDED', 'LIMIT_EXCEPTION_REMOVED', 'PAYMENT_RECORDED', 'PAYMENT_VOIDED',
      'PLAN_ARCHIVED', 'PLAN_ASSIGNED', 'PLAN_CREATED', 'PLAN_VERSIONED',
      'PLATFORM_BOOTSTRAP_ISSUED', 'PLATFORM_INVITATION_ACCEPTED', 'PLATFORM_INVITATION_ISSUED', 'PLATFORM_INVITATION_REVOKED', 'PLATFORM_STAFF_CHANGED',
    ]);
  });
});
