# High-Performance Concurrent HTTP Server (Node.js)

A learning project built on `node:http` (no frameworks) to study how a
server stays responsive under load.

## Implemented
- Routing, 404/405, size-limited body parsing (413)
- Fixed worker-thread pool with bounded queue (503 when full)
- Token-bucket rate limiter, per client IP (429), in-memory, single process
- Request timeout (AbortSignal), circuit breaker, graceful shutdown
- Config validation, JSON request logging, /metrics, Dockerfile

## Run
    npm install
    node src/index.js
    npm test

## Endpoints
GET /health, POST /echo, GET /cpu-sync, GET /cpu-worker,
GET /downstream, GET /stats, GET /metrics

## Benchmarks
See docs/benchmarks.md. Key result: with CPU load, /health p99 was
~1.4-2.4 s when work ran on the main thread and <1 ms with the worker pool.

## Known limitations
- Rate limiter and breaker state are per-process (not distributed)
- X-Forwarded-For is ignored (no trusted proxy)
- No integration tests yet; unit tests cover the rate limiter only
- Benchmarks are single-machine