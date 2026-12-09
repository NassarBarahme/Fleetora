import 'temporal-polyfill/full/global';
import { describe, expect, it } from 'vitest';
import { addBusinessDays } from '../../common/business-time.js';
import {
  ATTENTION_EXPIRY_DAYS,
  attentionReasons,
  sortAttention,
  EXPIRY_WINDOWS,
  endsOnBounds,
  expiryBounds,
  matchesBounds,
  nearLimitKeys,
  phaseBounds,
} from './company-attention.js';
import { SUBSCRIPTION_PHASES, subscriptionStatus } from './subscription-phase.js';

describe('needs-attention constants', () => {
  it('uses the approved windows', () => {
    expect(ATTENTION_EXPIRY_DAYS).toBe(14);
    expect(EXPIRY_WINDOWS).toEqual([7, 30, 60]);
  });
});

describe('phase bounds are the same rule as OD-95', () => {
  const today = '2026-12-09';
  // Every end date from 100 days before today to 100 days after, plus "no end date".
  const endDates: (string | null)[] = [null, ...Array.from({ length: 201 }, (_, i) => addBusinessDays(today, i - 100))];

  it.each([0, 1, 7, 30, 90])('selects exactly one phase per end date and it equals subscriptionStatus (grace %i)', (graceDays) => {
    for (const endsOn of endDates) {
      const expected = subscriptionStatus(endsOn, graceDays, today).phase;
      const matching = SUBSCRIPTION_PHASES.filter((phase) => matchesBounds(endsOn, phaseBounds(phase, graceDays, today)));
      expect(matching, `endsOn=${endsOn} grace=${graceDays}`).toEqual([expected]);
    }
  });

  it('puts the last active day in ACTIVE, the next day in GRACE and the day after the grace in READ_ONLY', () => {
    expect(matchesBounds('2026-12-09', phaseBounds('ACTIVE', 7, today))).toBe(true);
    expect(matchesBounds('2026-12-08', phaseBounds('GRACE', 7, today))).toBe(true);
    expect(matchesBounds('2026-12-02', phaseBounds('GRACE', 7, today))).toBe(true);
    expect(matchesBounds('2026-12-01', phaseBounds('READ_ONLY', 7, today))).toBe(true);
  });

  it('treats a grace of 0 days as no GRACE phase', () => {
    expect(matchesBounds('2026-12-08', phaseBounds('GRACE', 0, today))).toBe(false);
    expect(matchesBounds('2026-12-08', phaseBounds('READ_ONLY', 0, today))).toBe(true);
  });

  it('never selects a company without an end date as GRACE or READ_ONLY', () => {
    expect(matchesBounds(null, phaseBounds('ACTIVE', 7, today))).toBe(true);
    expect(matchesBounds(null, phaseBounds('GRACE', 7, today))).toBe(false);
    expect(matchesBounds(null, phaseBounds('READ_ONLY', 7, today))).toBe(false);
  });
});

describe('expiry window', () => {
  const today = '2026-12-09';
  it('includes today and the last day of the window, and nothing with no end date', () => {
    expect(matchesBounds('2026-12-09', expiryBounds(7, today))).toBe(true);
    expect(matchesBounds('2026-12-16', expiryBounds(7, today))).toBe(true);
    expect(matchesBounds('2026-12-17', expiryBounds(7, today))).toBe(false);
    expect(matchesBounds('2026-12-08', expiryBounds(7, today))).toBe(false);
    expect(matchesBounds(null, expiryBounds(60, today))).toBe(false);
  });
  it('only selects companies that are still ACTIVE', () => {
    for (const days of EXPIRY_WINDOWS)
      for (let offset = -10; offset <= days + 5; offset += 1) {
        const endsOn = addBusinessDays(today, offset);
        if (matchesBounds(endsOn, expiryBounds(days, today))) expect(subscriptionStatus(endsOn, 7, today).phase).toBe('ACTIVE');
      }
  });
});

describe('combined filters', () => {
  const today = '2026-12-09';
  it('intersects a phase and an expiry window', () => {
    const bounds = endsOnBounds({ phase: 'ACTIVE', expiresWithinDays: 7 }, 7, today);
    expect(matchesBounds('2026-12-12', bounds)).toBe(true);
    expect(matchesBounds('2026-12-30', bounds)).toBe(false);
    expect(matchesBounds('2026-12-01', bounds)).toBe(false);
  });
  it('can be empty (GRACE companies have already ended, so none expire in the future)', () => {
    const bounds = endsOnBounds({ phase: 'GRACE', expiresWithinDays: 30 }, 7, today);
    for (let offset = -40; offset <= 40; offset += 1) expect(matchesBounds(addBusinessDays(today, offset), bounds)).toBe(false);
  });
  it('matches everything without filters', () => {
    expect(matchesBounds(null, endsOnBounds({}, 7, today))).toBe(true);
    expect(matchesBounds('2020-01-01', endsOnBounds({}, 7, today))).toBe(true);
  });
});

describe('near plan limit (>= 90% of any effective limit)', () => {
  const unlimited = { maxDrivers: null, maxStaffUsers: null, maxMerchants: null, maxParcelsPerMonth: null };
  const none = { drivers: 0, staffUsers: 0, merchants: 0, parcelsThisMonth: 0 };
  it('flags a limit at exactly 90% and at or over 100%', () => {
    expect(nearLimitKeys({ ...unlimited, maxDrivers: 10 }, { ...none, drivers: 9 })).toEqual(['drivers']);
    expect(nearLimitKeys({ ...unlimited, maxDrivers: 10 }, { ...none, drivers: 10 })).toEqual(['drivers']);
    expect(nearLimitKeys({ ...unlimited, maxDrivers: 10 }, { ...none, drivers: 14 })).toEqual(['drivers']);
  });
  it('does not flag below 90%, including the 80% NEAR band of OD-73', () => {
    expect(nearLimitKeys({ ...unlimited, maxDrivers: 10 }, { ...none, drivers: 8 })).toEqual([]);
    expect(nearLimitKeys({ ...unlimited, maxParcelsPerMonth: 1000 }, { ...none, parcelsThisMonth: 899 })).toEqual([]);
    expect(nearLimitKeys({ ...unlimited, maxParcelsPerMonth: 1000 }, { ...none, parcelsThisMonth: 900 })).toEqual(['parcelsThisMonth']);
  });
  it('ignores unlimited limits and reports every limit that qualifies', () => {
    expect(nearLimitKeys(unlimited, { drivers: 999, staffUsers: 999, merchants: 999, parcelsThisMonth: 999 })).toEqual([]);
    expect(
      nearLimitKeys({ maxDrivers: 10, maxStaffUsers: 5, maxMerchants: null, maxParcelsPerMonth: 100 }, { drivers: 10, staffUsers: 1, merchants: 50, parcelsThisMonth: 95 }),
    ).toEqual(['drivers', 'parcelsThisMonth']);
  });
  it('treats a limit of 0 as reached (OD-73)', () => {
    expect(nearLimitKeys({ ...unlimited, maxMerchants: 0 }, none)).toEqual(['merchants']);
  });
});

describe('attention reasons for the platform dashboard inbox', () => {
  const today = '2026-12-09';
  const base = { graceDays: 7, today, nearLimit: [] as never[] };
  it('lists a PENDING company for approval and nothing else', () => {
    expect(attentionReasons({ ...base, status: 'PENDING', endsOn: null })).toEqual(['PENDING_APPROVAL']);
  });
  it('lists GRACE and READ_ONLY companies', () => {
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-12-05' })).toEqual(['GRACE']);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-11-01' })).toEqual(['READ_ONLY']);
  });
  it('lists companies ending within 14 days, today and day 14 included, and not day 15', () => {
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-12-09' })).toEqual(['EXPIRING_SOON']);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-12-23' })).toEqual(['EXPIRING_SOON']);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-12-24' })).toEqual([]);
  });
  it('lists near-limit companies and combines reasons', () => {
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: null, nearLimit: ['drivers'] })).toEqual(['NEAR_LIMIT']);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2026-12-05', nearLimit: ['drivers'] })).toEqual(['GRACE', 'NEAR_LIMIT']);
  });
  it('ignores suspended and rejected companies and healthy ones', () => {
    expect(attentionReasons({ ...base, status: 'SUSPENDED', endsOn: '2026-11-01', nearLimit: ['drivers'] })).toEqual([]);
    expect(attentionReasons({ ...base, status: 'REJECTED', endsOn: null })).toEqual([]);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: null })).toEqual([]);
    expect(attentionReasons({ ...base, status: 'ACTIVE', endsOn: '2027-06-01' })).toEqual([]);
  });
  it('orders rows by severity, then name', () => {
    const rows = [
      { name: 'B', reasons: ['NEAR_LIMIT'] },
      { name: 'A', reasons: ['PENDING_APPROVAL'] },
      { name: 'C', reasons: ['READ_ONLY'] },
      { name: 'D', reasons: ['GRACE', 'NEAR_LIMIT'] },
      { name: 'E', reasons: ['EXPIRING_SOON'] },
      { name: 'A2', reasons: ['READ_ONLY'] },
    ] as const;
    expect(sortAttention([...rows]).map((row) => row.name)).toEqual(['A2', 'C', 'D', 'A', 'E', 'B']);
  });
});
