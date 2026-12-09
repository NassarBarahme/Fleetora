export type LogoLimitResult = { allowed: boolean; retryAfterSeconds: number };

/**
 * OD-215: a fixed window of logo changes per company. Re-encoding an image costs CPU, so
 * every authorised attempt is counted, accepted or not. The key is the trusted company id
 * from the token, never a client value. In memory and synchronous, so concurrent requests
 * cannot all observe the same count; bounded, so it cannot grow without limit.
 */
export class CompanyLogoLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 10 * 60_000,
    private readonly maxEntries = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.windows.size;
  }

  consume(companyId: string): LogoLimitResult {
    const now = this.now();
    for (const [key, window] of this.windows) {
      if (window.resetAt > now) break;
      this.windows.delete(key);
    }
    const current = this.windows.get(companyId);
    if (current) {
      if (current.count >= this.max) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
      current.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }
    // Map order is creation order, which is expiry order for a fixed window.
    while (this.windows.size >= this.maxEntries) {
      const oldest = this.windows.keys().next().value;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
    this.windows.set(companyId, { count: 1, resetAt: now + this.windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
