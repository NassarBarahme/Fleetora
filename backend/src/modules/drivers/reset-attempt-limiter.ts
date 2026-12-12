import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

export type ResetLock = { scope: 'PHONE' | 'SOURCE'; retryAfterSeconds: number };
type Counter = { failures: number; resetAt: number };

/**
 * OD-243: failed reset-code attempts, counted per phone (whether or not the
 * phone has an account, so every phone gets the same answers) and per network
 * source (`rateLimitSource`, across phones). Five failures lock the phone and
 * twenty lock the source for the rest of a 15-minute window. Only failures are
 * counted, so the documented five tries per phone are always reachable. In
 * memory, like the sign-in limiter (one backend instance).
 */
@Injectable()
export class ResetAttemptLimiter {
  static readonly MAX = 5;
  static readonly SOURCE_MAX = 20;
  static readonly WINDOW_MS = 15 * 60_000;
  private readonly counters = new Map<string, Counter>();
  constructor(private readonly now: () => number = Date.now) {}

  private key(kind: 'phone' | 'source', value: string) {
    return createHash('sha256').update(`reset-attempts:${kind}:${value}`).digest('hex');
  }
  private counter(key: string): Counter {
    const current = this.counters.get(key);
    if (current && current.resetAt > this.now()) return current;
    const fresh = { failures: 0, resetAt: this.now() + ResetAttemptLimiter.WINDOW_MS };
    this.counters.set(key, fresh);
    return fresh;
  }
  private seconds(counter: Counter) {
    return Math.max(1, Math.ceil((counter.resetAt - this.now()) / 1000));
  }
  /** A locked phone or source may not try; a null source is limited per phone only. */
  locked(phone: string, source: string | null): ResetLock | null {
    const byPhone = this.counter(this.key('phone', phone));
    if (byPhone.failures >= ResetAttemptLimiter.MAX) return { scope: 'PHONE', retryAfterSeconds: this.seconds(byPhone) };
    if (source === null) return null;
    const bySource = this.counter(this.key('source', source));
    return bySource.failures >= ResetAttemptLimiter.SOURCE_MAX ? { scope: 'SOURCE', retryAfterSeconds: this.seconds(bySource) } : null;
  }
  /** Records one failure and returns the attempts left for the phone. */
  fail(phone: string, source: string | null): number {
    const byPhone = this.counter(this.key('phone', phone));
    byPhone.failures += 1;
    if (source !== null) this.counter(this.key('source', source)).failures += 1;
    if (this.counters.size > 50_000) for (const [k, v] of this.counters) if (v.resetAt <= this.now()) this.counters.delete(k);
    return Math.max(0, ResetAttemptLimiter.MAX - byPhone.failures);
  }
  /** After a successful reset; the source keeps its count. */
  clear(phone: string) {
    this.counters.delete(this.key('phone', phone));
  }
}
