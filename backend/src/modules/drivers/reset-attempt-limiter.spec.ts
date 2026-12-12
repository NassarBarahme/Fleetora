import { describe, expect, it } from 'vitest';
import { ResetAttemptLimiter } from './reset-attempt-limiter.js';

describe('OD-243 reset attempt limiter', () => {
  it('counts failures per phone, locks after five, and unlocks after the window', () => {
    let now = 0;
    const limiter = new ResetAttemptLimiter(() => now);
    expect(limiter.locked('+970599000001')).toBeNull();
    expect([1, 2, 3, 4, 5].map(() => limiter.fail('+970599000001'))).toEqual([4, 3, 2, 1, 0]);
    expect(limiter.locked('+970599000001')).toBe(900);
    expect(limiter.locked('+970599000002')).toBeNull();
    now = ResetAttemptLimiter.WINDOW_MS + 1;
    expect(limiter.locked('+970599000001')).toBeNull();
    limiter.fail('+970599000001');
    limiter.clear('+970599000001');
    expect(limiter.fail('+970599000001')).toBe(4);
  });
});
