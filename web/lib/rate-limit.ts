// Token buckets, one per key (a client address), for the renders the page cache lets through without
// a cached copy: shared filtered links opened from outside the site (lib/page-cache.ts). Each key holds
// up to `burst` tokens and gains one every `everyMs`; a request takes one or is refused. Bounded in
// memory (`maxKeys`, the oldest key out first). Pure apart from the clock it is given; unit-tested in
// lib/__tests__/rate-limit.test.ts.
//
//   const b = new TokenBuckets({ burst: 6, everyMs: 20_000 });
//   if (!b.take(ip)) …refuse…

export class TokenBuckets {
  private readonly burst: number;
  private readonly everyMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor({ burst, everyMs, maxKeys = 10_000, now = Date.now }: { burst: number; everyMs: number; maxKeys?: number; now?: () => number }) {
    this.burst = burst;
    this.everyMs = everyMs;
    this.maxKeys = maxKeys;
    this.now = now;
  }

  /** Take a token for `key`: true when there was one. */
  take(key: string): boolean {
    const now = this.now();
    const b = this.buckets.get(key);
    let tokens = this.burst;
    if (b) {
      tokens = Math.min(this.burst, b.tokens + (now - b.at) / this.everyMs);
      this.buckets.delete(key); // re-inserted last: the Map stays in least-recently-used order
    }
    const ok = tokens >= 1;
    this.buckets.set(key, { tokens: ok ? tokens - 1 : tokens, at: now });
    for (const k of this.buckets.keys()) {
      if (this.buckets.size <= this.maxKeys) break;
      this.buckets.delete(k);
    }
    return ok;
  }

  get size(): number {
    return this.buckets.size;
  }
}
