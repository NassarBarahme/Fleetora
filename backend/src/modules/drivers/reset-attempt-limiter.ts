import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

/**
 * OD-243: failed reset-code attempts per phone, counted whether or not the
 * phone has an account, so every phone gets the same answers. Five failures
 * lock the phone for the rest of a 15-minute window. In memory, like the
 * sign-in limiter (one backend instance).
 */
@Injectable()
export class ResetAttemptLimiter {
  static readonly MAX = 5;
  static readonly WINDOW_MS = 15 * 60_000;
  private readonly counters = new Map<string, { failures: number; resetAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  private key(phone: string) {
    return createHash('sha256').update(`reset-attempts:${phone}`).digest('hex');
  }
  private counter(phone: string) {
    const key = this.key(phone);
    const current = this.counters.get(key);
    if (current && current.resetAt > this.now()) return { key, current };
    const fresh = { failures: 0, resetAt: this.now() + ResetAttemptLimiter.WINDOW_MS };
    this.counters.set(key, fresh);
    return { key, current: fresh };
  }
  /** Locked phones may not try; returns the seconds until the window ends. */
  locked(phone: string): number | null {
    const { current } = this.counter(phone);
    return current.failures >= ResetAttemptLimiter.MAX ? Math.max(1, Math.ceil((current.resetAt - this.now()) / 1000)) : null;
  }
  /** Records one failure and returns the attempts left. */
  fail(phone: string): number {
    const { current } = this.counter(phone);
    current.failures += 1;
    if (this.counters.size > 50_000) for (const [k, v] of this.counters) if (v.resetAt <= this.now()) this.counters.delete(k);
    return Math.max(0, ResetAttemptLimiter.MAX - current.failures);
  }
  clear(phone: string) {
    this.counters.delete(this.key(phone));
  }
}
