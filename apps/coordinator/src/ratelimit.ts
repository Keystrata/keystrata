/** Fixed-window-ish token bucket keyed by string. In-memory; swap for Redis when scaling out. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; updated: number }>();
  constructor(
    private capacity: number,
    private refillPerMs: number,
    private now: () => number = Date.now,
  ) {}

  static perMinute(n: number, now?: () => number) {
    return new RateLimiter(n, n / 60_000, now);
  }

  /** returns 0 if allowed, otherwise ms until a token is available */
  take(key: string): number {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, updated: t };
    b.tokens = Math.min(this.capacity, b.tokens + (t - b.updated) * this.refillPerMs);
    b.updated = t;
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - b.tokens) / this.refillPerMs);
  }
}
