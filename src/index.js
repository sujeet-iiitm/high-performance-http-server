import http from 'node:http';
import { Worker } from 'node:worker_threads';
import { WorkerPool, QueueFullError } from './worker-pool.js';
import { TokenBucketLimiter } from './rate-limiter.js';
import { callDownstream } from './downstream.js';
import { CircuitBreaker, CircuitOpenError } from './circuit-breaker.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const log = createLogger({ enabled: config.logRequests });

const PORT = config.port;
const MAX_BODY_BYTES = config.maxBodyBytes;

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function getPathname(reqUrl) {
    return new URL(reqUrl, 'http://localhost').pathname;
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declaredLength = Number(req.headers['content-length']);
    if (declaredLength > maxBytes) {
      return reject(new HttpError(413, 'Payload Too Large'));
    }

    const chunks = [];
    let receivedBytes = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      receivedBytes += chunk.length;
      if (receivedBytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0; // release memory already collected
        return reject(new HttpError(413, 'Payload Too Large'));
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function handleHealth(req, res) {
  sendJson(res, 200, { status: 'ok' });
}

async function handleEcho(req, res) {
  const raw = await readBody(req, MAX_BODY_BYTES);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  sendJson(res, 200, { received: parsed });
}

function fibonacci(n) {
  return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2);
}

function handleCpuSync(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const n = Number(url.searchParams.get('n') ?? 38);
  if (!Number.isInteger(n) || n < 1 || n > 45) {
    throw new HttpError(400, 'n must be an integer between 1 and 45');
  }
  const startedAt = performance.now();
  const result = fibonacci(n); // synchronous: blocks the event loop
  sendJson(res, 200, { n, result, tookMs: Math.round(performance.now() - startedAt) });
}

function parseFibN(reqUrl) {
  const url = new URL(reqUrl, 'http://localhost');
  const n = Number(url.searchParams.get('n') ?? 38);
  if (!Number.isInteger(n) || n < 1 || n > 45) {
    throw new HttpError(400, 'n must be an integer between 1 and 45');
  }
  return n;
}

const fibPool = new WorkerPool({
  file: new URL('./fib-worker.js', import.meta.url),
  size: config.workerPoolSize,
  maxQueue: config.queueMax,
});

async function handleCpuWorker(req, res) {
  const n = parseFibN(req.url);
  const startedAt = performance.now();
  try {
    const result = await fibPool.run({ n });
    sendJson(res, 200, { n, result, totalMs: Math.round(performance.now() - startedAt) });
  } catch (err) {
    if (err instanceof QueueFullError) {
      return sendJson(res, 503, { error: 'Server busy, retry later' }, { 'Retry-After': '1' });
    }
    throw err;
  }
}

function handleStats(req, res) {
  sendJson(res, 200, { ...fibPool.stats, breaker: downstreamBreaker.state });
}

const RATE_CAPACITY = config.rateCapacity;
const limiter = new TokenBucketLimiter({
  capacity: RATE_CAPACITY,
  refillPerSec: config.rateRefill,
});

const cleanupTimer = limiter.startCleanup();

function applyRateLimit(req, res) {
  const clientKey = req.socket.remoteAddress ?? 'unknown';
  const result = limiter.take(clientKey);
  res.setHeader('X-RateLimit-Limit', RATE_CAPACITY);
  res.setHeader('X-RateLimit-Remaining', result.remaining);
  if (!result.allowed) {
    res.setHeader('Retry-After', result.retryAfterSec);
    throw new HttpError(429, 'Too Many Requests');
  }
}

const downstreamBreaker = new CircuitBreaker({
  failureThreshold: config.breakerThreshold,
  resetTimeoutMs: config.breakerResetMs,
});

async function handleDownstream(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const delayMs = Number(url.searchParams.get('delay') ?? 100);
  const shouldFail = url.searchParams.get('fail') === '1';
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 10000) {
    throw new HttpError(400, 'delay must be an integer between 0 and 10000');
  }

  const signal = AbortSignal.timeout(config.requestTimeoutMs);
  try {
    const result = await downstreamBreaker.call(() =>
      callDownstream({ delayMs, shouldFail, signal })
    );
    sendJson(res, 200, result);
  } catch (err) {
    if (err instanceof CircuitOpenError) {
      return sendJson(res, 503, { error: 'Downstream unavailable' }, { 'Retry-After': '5' });
    }
    if (err.name === 'TimeoutError') {
      throw new HttpError(504, 'Downstream timed out');
    }
    throw err;
  }
}

const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();

function handleMetrics(req, res) {
  const toMs = (ns) => Math.round(ns / 1e4) / 100;
  sendJson(res, 200, {
    eventLoopDelayMs: {
      p50: toMs(loopDelay.percentile(50)),
      p99: toMs(loopDelay.percentile(99)),
      max: toMs(loopDelay.max),
    },
    pool: fibPool.stats,
    breaker: downstreamBreaker.state,
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    uptimeSec: Math.round(process.uptime()),
  });
  loopDelay.reset();
}

// path -> (method -> handler)
const routes = new Map([
  ['/health', new Map([['GET', handleHealth]])],
  ['/echo', new Map([['POST', handleEcho]])],
  ['/cpu-sync', new Map([['GET', handleCpuSync]])],
  ['/cpu-worker', new Map([['GET', handleCpuWorker]])],
  ['/stats', new Map([['GET', handleStats]])],
  ['/downstream', new Map([['GET', handleDownstream]])],
  ['/metrics', new Map([['GET', handleMetrics]])],
]);

async function handleRequest(req, res) {
  applyRateLimit(req,res);
  const pathname = getPathname(req.url);
  const methods = routes.get(pathname);

  if (!methods) {
    throw new HttpError(404, 'Not Found');
  }
  const handler = methods.get(req.method);
  if (!handler) {
    const allow = [...methods.keys()].join(', ');
    return sendJson(res, 405, { error: 'Method Not Allowed' }, { Allow: allow });
  }
  await handler(req, res);
}

const server = http.createServer(async (req, res) => {
  const startedAt = performance.now();
  res.on('finish', () => {
    log('info', 'request', {
      method: req.method,
      path: req.url,
      status: res.statusCode,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    });
  });
  try {
    await handleRequest(req, res);
  } catch (err) {
    if (res.headersSent) {
      return res.destroy();
    }
    if (err instanceof HttpError) {
      const headers = err.statusCode === 413 ? { Connection: 'close' } : {};
      return sendJson(res, err.statusCode, { error: err.message }, headers);
    }
    console.error('Unhandled error:', err);
    sendJson(res, 500, { error: 'Internal Server Error' });
  }
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, config.shutdownTimeoutMs);
  forceTimer.unref();

  server.close(); // naye connections band
  server.closeIdleConnections(); // khali keep-alive connections band

  await new Promise((resolve) => server.once('close', resolve)); // chalti requests khatam
  await fibPool.close(); // workers band
  clearInterval(cleanupTimer); // limiter timer band
  loopDelay.disable();
  console.log('Shutdown complete');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));