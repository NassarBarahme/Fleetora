import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { ADMIN_INVITATION_RESENDS_PER_HOUR, adminInvitationState, resendLimitReached } from './admin-invitation.js';

const now = Temporal.Instant.from('2026-12-09T12:00:00Z');
const at = (iso: string) => Temporal.Instant.from(iso);
const base = { expiresAt: at('2026-12-10T12:00:00Z'), acceptedAt: null, revokedAt: null };

describe('company administrator invitation state', () => {
  it('is NONE without an invitation', () => {
    expect(adminInvitationState(null, now)).toBe('NONE');
  });
  it('is PENDING before expiry and EXPIRED at and after it', () => {
    expect(adminInvitationState(base, now)).toBe('PENDING');
    expect(adminInvitationState({ ...base, expiresAt: now }, now)).toBe('EXPIRED');
    expect(adminInvitationState({ ...base, expiresAt: at('2026-12-08T00:00:00Z') }, now)).toBe('EXPIRED');
  });
  it('lets acceptance and revocation win over expiry', () => {
    expect(adminInvitationState({ ...base, acceptedAt: at('2026-12-09T11:00:00Z') }, now)).toBe('ACCEPTED');
    expect(adminInvitationState({ ...base, revokedAt: at('2026-12-09T11:00:00Z') }, now)).toBe('REVOKED');
    expect(adminInvitationState({ ...base, expiresAt: at('2026-12-01T00:00:00Z'), revokedAt: at('2026-12-02T00:00:00Z') }, now)).toBe('REVOKED');
  });
});

describe('resend limit: at most 3 per hour per company', () => {
  it('allows 3 resends an hour', () => {
    expect(ADMIN_INVITATION_RESENDS_PER_HOUR).toBe(3);
  });
  it('is not reached with fewer than 3 resends in the last hour', () => {
    expect(resendLimitReached([], now)).toBe(false);
    expect(resendLimitReached([at('2026-12-09T11:30:00Z'), at('2026-12-09T11:45:00Z')], now)).toBe(false);
  });
  it('is reached at 3 resends inside the last hour', () => {
    expect(resendLimitReached([at('2026-12-09T11:10:00Z'), at('2026-12-09T11:30:00Z'), at('2026-12-09T11:59:00Z')], now)).toBe(true);
  });
  it('does not count resends that are an hour old or older', () => {
    expect(resendLimitReached([at('2026-12-09T11:00:00Z'), at('2026-12-09T10:00:00Z'), at('2026-12-09T11:30:00Z')], now)).toBe(false);
    expect(resendLimitReached([at('2026-12-09T11:00:01Z'), at('2026-12-09T11:30:00Z'), at('2026-12-09T11:59:00Z')], now)).toBe(true);
  });
});
