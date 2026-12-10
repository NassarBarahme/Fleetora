import { describe, expect, it } from 'vitest';
import { CompanyLogoLimiter } from './company-logo.limiter.js';

describe('OD-215 logo change rate limit', () => {
  const clock = (start = 1_000_000) => {
    let now = start;
    return { now: () => now, advance: (ms: number) => { now += ms; } };
  };

  it('allows the configured number of attempts per company in a window, then refuses with a retry delay', () => {
    const time = clock();
    const limiter = new CompanyLogoLimiter(3, 60_000, 100, time.now);
    for (let attempt = 0; attempt < 3; attempt += 1) expect(limiter.consume('company-a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    time.advance(20_000);
    expect(limiter.consume('company-a')).toEqual({ allowed: false, retryAfterSeconds: 40 });
  });

  it('counts each company on its own, so one tenant never uses up another tenant allowance', () => {
    const limiter = new CompanyLogoLimiter(1, 60_000, 100, clock().now);
    expect(limiter.consume('company-a').allowed).toBe(true);
    expect(limiter.consume('company-a').allowed).toBe(false);
    expect(limiter.consume('company-b').allowed).toBe(true);
  });

  it('starts a fresh window after the old one ends', () => {
    const time = clock();
    const limiter = new CompanyLogoLimiter(1, 60_000, 100, time.now);
    limiter.consume('company-a');
    expect(limiter.consume('company-a').allowed).toBe(false);
    time.advance(60_000);
    expect(limiter.consume('company-a').allowed).toBe(true);
  });

  it('stays bounded: expired entries are dropped and the oldest is evicted when full', () => {
    const time = clock();
    const limiter = new CompanyLogoLimiter(1, 60_000, 2, time.now);
    limiter.consume('a');
    time.advance(1);
    limiter.consume('b');
    time.advance(1);
    limiter.consume('c');
    expect(limiter.size).toBe(2);
    time.advance(60_000);
    limiter.consume('d');
    expect(limiter.size).toBe(1);
  });
});
