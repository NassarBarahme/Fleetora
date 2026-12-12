import { describe, expect, it } from 'vitest';
import { IncidentRateLimiter } from './incident-rate-limiter.js';

describe('OD-245 incident rate limiter', () => {
  it('allows 10 reports per driver per hour, then 429 with the wait; other drivers unaffected', () => {
    let now = 0;
    const limiter = new IncidentRateLimiter(() => now);
    for (let i = 0; i < IncidentRateLimiter.MAX; i++) limiter.take('w1');
    try {
      limiter.take('w1');
      expect.unreachable();
    } catch (error) {
      expect((error as { getStatus(): number }).getStatus()).toBe(429);
      expect((error as { getResponse(): { retryAfterSeconds: number } }).getResponse().retryAfterSeconds).toBe(3600);
    }
    expect(() => limiter.take('w2')).not.toThrow();
    now = IncidentRateLimiter.WINDOW_MS;
    expect(() => limiter.take('w1')).not.toThrow();
  });
});
