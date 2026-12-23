export function refill(tokens, elapsedMs, capacity, refillPerSec) {
  // naye tokens = purane + (elapsedMs/1000 * refillPerSec), par capacity se zyada nahi
  return Math.min(capacity, tokens + (elapsedMs/1000 * refillPerSec));
}

export class TokenBucketLimiter {
  #capacity;
  #refillPerSec;
  #idleTtlMs;
  #now;
  #buckets = new Map(); // key -> { tokens, lastRefillAt }

  constructor({ capacity, refillPerSec, idleTtlMs = 60_000, now = () => performance.now() }) {
    this.#capacity = capacity;
    this.#refillPerSec = refillPerSec;
    this.#idleTtlMs = idleTtlMs;
    this.#now = now;
  }

  take(key) {
    const now = this.#now();
    let bucket = this.#buckets.get(key);

    if (!bucket) {
      bucket = { tokens: this.#capacity, lastRefillAt: now }; // naya client: poori balti
      this.#buckets.set(key, bucket);
    } else {
      bucket.tokens = refill(bucket.tokens, now - bucket.lastRefillAt, this.#capacity, this.#refillPerSec);
      bucket.lastRefillAt = now;
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterSec: 0 };
    }
    const retryAfterSec = Math.ceil((1 - bucket.tokens) / this.#refillPerSec);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  sweep() {
    const now = this.#now();
    for (const [key, bucket] of this.#buckets) {
      if (now - bucket.lastRefillAt > this.#idleTtlMs) this.#buckets.delete(key);
    }
  }

  startCleanup() {
    const timer = setInterval(() => this.sweep(), this.#idleTtlMs);
    timer.unref(); // sirf yeh timer process ko zinda na rakhe
    return timer;
  }

  get size() {
    return this.#buckets.size;
  }
}