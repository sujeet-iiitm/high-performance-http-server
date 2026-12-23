import test from 'node:test';
import assert from 'node:assert/strict';
import { refill, TokenBucketLimiter } from '../../src/rate-limiter.js';

test('refill adds tokens based on elapsed time', () => {
  assert.equal(refill(0, 2000, 10, 1), 2);
});

test('refill never exceeds capacity', () => {
  assert.equal(refill(9, 5000, 10, 1), 10);
});

test('burst allowed up to capacity, then rejected', () => {
  let t = 0;
  const limiter = new TokenBucketLimiter({ capacity: 3, refillPerSec: 1, now: () => t });
  const results = [1, 2, 3, 4].map(() => limiter.take('a').allowed);
  assert.deepEqual(results, [true, true, true, false]);
});

test('tokens come back as time passes', () => {
  let t = 0;
  const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSec: 1, now: () => t });
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('a').allowed, false);
  t = 1000; // 1 second baad
  assert.equal(limiter.take('a').allowed, true);
});

test('clients have separate buckets', () => {
  const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSec: 1, now: () => 0 });
  assert.equal(limiter.take('a').allowed, true);
  assert.equal(limiter.take('b').allowed, true);
});

test('sweep removes idle clients', () => {
  let t = 0;
  const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSec: 1, idleTtlMs: 1000, now: () => t });
  limiter.take('a');
  t = 5000;
  limiter.sweep();
  assert.equal(limiter.size, 0);
});