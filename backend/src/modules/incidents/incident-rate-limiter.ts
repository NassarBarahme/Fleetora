import { HttpException, Injectable } from '@nestjs/common';

/**
 * OD-245: report creations per driver, at most 10 per hour (a replay of the
 * same idempotency key is answered before it counts). In memory, like the
 * other limiters (one backend instance).
 */
@Injectable()
export class IncidentRateLimiter {
  static readonly MAX = 10;
  static readonly WINDOW_MS = 60 * 60_000;
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  take(workerId: string) {
    const now = this.now();
    let window = this.windows.get(workerId);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + IncidentRateLimiter.WINDOW_MS };
      this.windows.set(workerId, window);
    }
    if (window.count >= IncidentRateLimiter.MAX)
      throw new HttpException(
        {
          message: 'Too many incident reports. Try again later.',
          code: 'RATE_LIMITED',
          retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)),
        },
        429,
      );
    window.count += 1;
    if (this.windows.size > 10_000)
      for (const [key, value] of this.windows) if (value.resetAt <= now) this.windows.delete(key);
  }
}
