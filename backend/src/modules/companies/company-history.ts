import { Temporal } from 'temporal-polyfill';

/** OD-76: company audit events that change the company status. */
export const STATUS_EVENT_ACTIONS = [
  'COMPANY_REGISTRATION_REQUESTED',
  'COMPANY_CREATED',
  'COMPANY_APPROVED',
  'COMPANY_REJECTED',
  'COMPANY_SUSPENDED',
  'COMPANY_REACTIVATED',
  'COMPANY_RESUBMITTED',
] as const;
export type StatusAction = (typeof STATUS_EVENT_ACTIONS)[number];
const STATUSES = ['PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED'] as const;
export type Status = (typeof STATUSES)[number];

type Event = { id: string; action: string; createdAt: string; details: unknown; actorId: string | null };
export type StatusHistoryEntry = {
  id: string;
  action: StatusAction | 'SINCE_REGISTRATION';
  from: Status | null;
  to: Status;
  reason: string | null;
  actorName: string | null;
  at: string;
};

const isStatus = (value: unknown): value is Status => STATUSES.some((status) => status === value);
const isStatusAction = (value: string): value is StatusAction => STATUS_EVENT_ACTIONS.some((action) => action === value);
function field(details: unknown, key: string): unknown {
  return details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>)[key] : undefined;
}

/** The status before a transition, from the audited previous approval status and suspension flag. */
function previous(details: unknown): Status | null {
  if (field(details, 'previousSuspended') === true) return 'SUSPENDED';
  const status = field(details, 'previousStatus');
  return isStatus(status) ? status : null;
}

/** OD-76: the from → to of one status event; shared with the platform audit log (OD-80). */
export function statusTransition(action: StatusAction, details: unknown): { from: Status | null; to: Status } {
  switch (action) {
    case 'COMPANY_REGISTRATION_REQUESTED': return { from: null, to: 'PENDING' };
    case 'COMPANY_CREATED': return { from: null, to: 'ACTIVE' };
    case 'COMPANY_RESUBMITTED': return { from: 'REJECTED', to: 'PENDING' };
    case 'COMPANY_APPROVED': return { from: previous(details), to: 'ACTIVE' };
    case 'COMPANY_REJECTED': return { from: previous(details), to: 'REJECTED' };
    case 'COMPANY_SUSPENDED': return { from: previous(details), to: 'SUSPENDED' };
    case 'COMPANY_REACTIVATED': {
      // Reactivation lifts suspension and restores the approval status recorded before it.
      const restored = field(details, 'previousStatus');
      return { from: 'SUSPENDED', to: isStatus(restored) && restored !== 'SUSPENDED' ? restored : 'ACTIVE' };
    }
  }
}

/** OD-76: newest first; a company with no status events shows "Active since registration". */
export function companyStatusHistory(events: Event[], names: Map<string, string>, registeredAt: string): StatusHistoryEntry[] {
  const entries = [...events]
    // Newest first, compared as instants: ISO text drops trailing zeros in the fraction.
    .sort((a, b) => Temporal.Instant.compare(Temporal.Instant.from(b.createdAt), Temporal.Instant.from(a.createdAt)))
    .flatMap((event): StatusHistoryEntry[] => {
      const action = event.action;
      if (!isStatusAction(action)) return [];
      const reason = field(event.details, 'reason');
      return [{
        id: event.id,
        action,
        ...statusTransition(action, event.details),
        reason: typeof reason === 'string' && reason.trim() ? reason : null,
        actorName: event.actorId ? names.get(event.actorId) ?? null : null,
        at: event.createdAt,
      }];
    });
  return entries.length
    ? entries
    : [{ id: 'since-registration', action: 'SINCE_REGISTRATION', from: null, to: 'ACTIVE', reason: null, actorName: null, at: registeredAt }];
}
