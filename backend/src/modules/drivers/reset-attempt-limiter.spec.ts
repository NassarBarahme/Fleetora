import { describe, expect, it } from 'vitest';
import { ResetAttemptLimiter } from './reset-attempt-limiter.js';

describe('OD-243 reset attempt limiter', () => {
  it('counts failures per phone, locks after five, and unlocks after the window', () => {
    let now = 0;
    const limiter = new ResetAttemptLimiter(() => now);
    expect(limiter.locked('+970599000001', null)).toBeNull();
    expect([1, 2, 3, 4, 5].map(() => limiter.fail('+970599000001', null))).toEqual([4, 3, 2, 1, 0]);
    expect(limiter.locked('+970599000001', null)).toEqual({ scope: 'PHONE', retryAfterSeconds: 900 });
    expect(limiter.locked('+970599000002', null)).toBeNull();
    now = ResetAttemptLimiter.WINDOW_MS + 1;
    expect(limiter.locked('+970599000001', null)).toBeNull();
    limiter.fail('+970599000001', null);
    limiter.clear('+970599000001');
    expect(limiter.fail('+970599000001', null)).toBe(4);
  });

  it('counts failures per network source across phones; successes are never counted', () => {
    let now = 0;
    const limiter = new ResetAttemptLimiter(() => now);
    const source = 'ip:203.0.113.7';
    for (let i = 0; i < ResetAttemptLimiter.SOURCE_MAX; i++) {
      expect(limiter.locked(`+97059910${String(i).padStart(4, '0')}`, source)).toBeNull();
      limiter.fail(`+97059910${String(i).padStart(4, '0')}`, source);
    }
    // A fresh phone from the same source is refused; the same phone elsewhere is not.
    expect(limiter.locked('+970599200000', source)).toEqual({ scope: 'SOURCE', retryAfterSeconds: 900 });
    expect(limiter.locked('+970599200000', 'ip:198.51.100.1')).toBeNull();
    // Clearing a phone after a successful reset does not refund the source.
    limiter.clear('+970599100000');
    expect(limiter.locked('+970599100000', source)?.scope).toBe('SOURCE');
    now = ResetAttemptLimiter.WINDOW_MS + 1;
    expect(limiter.locked('+970599200000', source)).toBeNull();
  });

  it('an unattributed caller is limited per phone only', () => {
    const limiter = new ResetAttemptLimiter(() => 0);
    for (let i = 0; i < ResetAttemptLimiter.SOURCE_MAX + 5; i++) limiter.fail(`+9705993${String(i).padStart(5, '0')}`, null);
    expect(limiter.locked('+970599400000', null)).toBeNull();
  });
});
