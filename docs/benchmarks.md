# Benchmarks

## Setup
- Machine: 16 cores (`nproc`), Ubuntu, Node v22
- Load generator: autocannon, same machine as the server
- Server command:
  `RATE_CAPACITY=1000000 RATE_REFILL=1000000 WORKER_POOL_SIZE=2 QUEUE_MAX=100 node src/index.js`
- Rule: a run counts only if autocannon shows no "non 2xx" line.

## Results (single machine, numbers vary 30-40% between runs)

| Test | Result |
|---|---|
| GET /health, 50 conn, 10 s (3 runs) | ~57,700-58,800 RPS, p99 2 ms |
| POST /echo, 50 conn, 10 s (3 runs) | ~33,700-34,600 RPS, p99 3 ms |
| /cpu-sync?n=30 vs /cpu-worker?n=30, 10 conn | ~110-162 vs ~220-280 RPS |
| /cpu-sync?n=35 vs /cpu-worker?n=35, 4 conn | ~12-15 vs ~24.6 RPS |

## Responsiveness under CPU load (n=35)

| | /health p99 |
|---|---|
| no CPU load | 1-3 ms |
| with /cpu-sync load | 1417-2400 ms |
| with /cpu-worker load | <1 ms |

Event-loop delay max (from /metrics): 538 ms with cpu-sync, 16 ms with cpu-worker.

## Other measured behavior
- 8 simultaneous CPU requests, pool 2 + queue 2: 4 x 200, 4 x 503 (~20 ms)
- Rate limiter (capacity 10, refill 5/s): 64 requests allowed in ~11 s (expected ~65)
- Circuit breaker: calls after OPEN returned 503 in ~1 ms vs ~100 ms before

## Limitations
- Single machine, load generator shares CPU. Not a production guarantee.
- Not measured: CPU usage, long soak test, queue wait time.