function readInt(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}="${raw}": expected an integer between ${min} and ${max}`);
  }
  return value;
}

export function loadConfig() {
  return {
    port: readInt('PORT', 3000, { min: 0, max: 65535 }),
    maxBodyBytes: readInt('MAX_BODY_BYTES', 1024 * 1024, { min: 1 }),
    workerPoolSize: readInt('WORKER_POOL_SIZE', 2, { min: 1, max: 64 }),
    queueMax: readInt('QUEUE_MAX', 4, { min: 0 }),
    rateCapacity: readInt('RATE_CAPACITY', 10, { min: 1 }),
    rateRefill: readInt('RATE_REFILL', 5, { min: 1 }),
    requestTimeoutMs: readInt('REQUEST_TIMEOUT_MS', 1000, { min: 1 }),
    breakerThreshold: readInt('BREAKER_THRESHOLD', 3, { min: 1 }),
    breakerResetMs: readInt('BREAKER_RESET_MS', 5000, { min: 1 }),
    shutdownTimeoutMs: readInt('SHUTDOWN_TIMEOUT_MS', 10000, { min: 1 }),
    logRequests: process.env.LOG_REQUESTS !== '0',
  };
}