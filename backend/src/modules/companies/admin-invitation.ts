import { Temporal } from 'temporal-polyfill';

/** The platform owner may resend a company's administrator invitation at most this often. */
export const ADMIN_INVITATION_RESENDS_PER_HOUR = 3;
export type AdminInvitationState = 'NONE' | 'PENDING' | 'EXPIRED' | 'REVOKED' | 'ACCEPTED';

type InvitationTimes = { expiresAt: Temporal.Instant; acceptedAt: Temporal.Instant | null; revokedAt: Temporal.Instant | null };

/** Acceptance and revocation win over expiry; a pending invitation expires exactly at `expiresAt`. */
export function adminInvitationState(invitation: InvitationTimes | null, now: Temporal.Instant): AdminInvitationState {
  if (!invitation) return 'NONE';
  if (invitation.acceptedAt) return 'ACCEPTED';
  if (invitation.revokedAt) return 'REVOKED';
  return Temporal.Instant.compare(invitation.expiresAt, now) <= 0 ? 'EXPIRED' : 'PENDING';
}

/** True when the company already had the maximum resends within the last hour (exclusive of an hour ago). */
export function resendLimitReached(resentAt: Temporal.Instant[], now: Temporal.Instant): boolean {
  const since = now.subtract({ hours: 1 });
  return resentAt.filter((at) => Temporal.Instant.compare(at, since) > 0).length >= ADMIN_INVITATION_RESENDS_PER_HOUR;
}
