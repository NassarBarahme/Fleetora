import 'temporal-polyfill/full/global';
import { describe, expect, it } from 'vitest';
import { STATUS_EVENT_ACTIONS, companyStatusHistory } from './company-history.js';

const names = new Map([['owner', 'Platform Owner'], ['admin', 'Samer Haddad']]);
const event = (id: string, action: string, createdAt: string, details: Record<string, unknown>, actorId = 'owner') =>
  ({ id, action, createdAt, details, actorId });

describe('OD-76 company status history', () => {
  it('maps status events to from → to with actor, reason and date, newest first', () => {
    const history = companyStatusHistory([
      event('1', 'COMPANY_REGISTRATION_REQUESTED', '2026-01-16T08:00:00Z', {}, 'admin'),
      event('2', 'COMPANY_REJECTED', '2026-01-17T08:00:00Z', { previousStatus: 'PENDING', previousSuspended: false, reason: 'Missing documents' }),
      event('3', 'COMPANY_RESUBMITTED', '2026-01-18T08:00:00Z', { revision: 3 }, 'admin'),
      event('4', 'COMPANY_APPROVED', '2026-01-19T08:00:00Z', { previousStatus: 'PENDING', previousSuspended: false, reason: null }),
      event('5', 'COMPANY_SUSPENDED', '2026-02-01T08:00:00Z', { previousStatus: 'ACTIVE', previousSuspended: false, reason: 'Security review' }),
      event('6', 'COMPANY_REACTIVATED', '2026-02-02T08:00:00Z', { previousStatus: 'ACTIVE', previousSuspended: true, reason: null }),
    ], names, '2026-01-16T08:00:00Z');
    expect(history.map((entry) => [entry.action, entry.from, entry.to, entry.reason, entry.actorName])).toEqual([
      ['COMPANY_REACTIVATED', 'SUSPENDED', 'ACTIVE', null, 'Platform Owner'],
      ['COMPANY_SUSPENDED', 'ACTIVE', 'SUSPENDED', 'Security review', 'Platform Owner'],
      ['COMPANY_APPROVED', 'PENDING', 'ACTIVE', null, 'Platform Owner'],
      ['COMPANY_RESUBMITTED', 'REJECTED', 'PENDING', null, 'Samer Haddad'],
      ['COMPANY_REJECTED', 'PENDING', 'REJECTED', 'Missing documents', 'Platform Owner'],
      ['COMPANY_REGISTRATION_REQUESTED', null, 'PENDING', null, 'Samer Haddad'],
    ]);
    expect(history[0].at).toBe('2026-02-02T08:00:00Z');
  });
  it('starts a platform-created company as ACTIVE and ignores non-status events', () => {
    const history = companyStatusHistory([
      event('1', 'COMPANY_CREATED', '2026-03-01T08:00:00Z', {}),
      event('2', 'PLAN_ASSIGNED', '2026-03-02T08:00:00Z', { sequence: 2 }),
      event('3', 'COMPANY_PROFILE_CHANGED', '2026-03-03T08:00:00Z', {}),
    ], names, '2026-03-01T08:00:00Z');
    expect(history).toEqual([{ id: '1', action: 'COMPANY_CREATED', from: null, to: 'ACTIVE', reason: null, actorName: 'Platform Owner', at: '2026-03-01T08:00:00Z' }]);
    expect(STATUS_EVENT_ACTIONS).not.toContain('PLAN_ASSIGNED');
  });
  it('shows one "Active since registration" entry when there are no status events', () => {
    expect(companyStatusHistory([], names, '2025-05-10T07:00:00Z')).toEqual([
      { id: 'since-registration', action: 'SINCE_REGISTRATION', from: null, to: 'ACTIVE', reason: null, actorName: null, at: '2025-05-10T07:00:00Z' },
    ]);
  });
  it('never trusts an unknown previous status from event details', () => {
    const [entry] = companyStatusHistory([
      event('1', 'COMPANY_APPROVED', '2026-01-19T08:00:00Z', { previousStatus: '<script>', previousSuspended: 'yes' }),
    ], names, '2026-01-16T08:00:00Z');
    expect(entry.from).toBeNull();
  });
  it('orders by instant, not by text: whole seconds and short fractions are not "later"', () => {
    // As text, "…00Z" > "…00.003Z" and "….1Z" > "….101Z"; as instants they are earlier.
    const history = companyStatusHistory([
      event('1', 'COMPANY_REGISTRATION_REQUESTED', '2026-12-01T10:00:00Z', {}),
      event('2', 'COMPANY_APPROVED', '2026-12-01T10:00:00.001Z', {}),
      event('3', 'COMPANY_SUSPENDED', '2026-12-01T10:00:00.1Z', {}),
      event('4', 'COMPANY_REACTIVATED', '2026-12-01T10:00:00.101Z', {}),
    ], names, '2026-12-01T10:00:00Z');
    expect(history.map((entry) => entry.id)).toEqual(['4', '3', '2', '1']);
  });
});
