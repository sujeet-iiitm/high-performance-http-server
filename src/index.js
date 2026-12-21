import http from 'node:http';
import { Worker } from 'node:worker_threads';

const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES ?? 1024 * 1024);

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

const fibWorker = new Worker(new URL('./fib-worker.js', import.meta.url));
const pendingJobs = new Map(); // id -> { resolve, reject }
let nextJobId = 0;

fibWorker.on('message', ({ id, result }) => {
  const job = pendingJobs.get(id);
  pendingJobs.delete(id);
  job?.resolve(result);
});

fibWorker.on('error', (err) => {
  console.error('Worker error:', err);
  for (const job of pendingJobs.values()) job.reject(err);
  pendingJobs.clear();
});

function runFibInWorker(n) {
  return new Promise((resolve, reject) => {
    const id = nextJobId++;
    pendingJobs.set(id, { resolve, reject });
    fibWorker.postMessage({ id, n });
  });
}

async function handleCpuWorker(req, res) {
  const n = parseFibN(req.url);
  const startedAt = performance.now();
  const result = await runFibInWorker(n);
  sendJson(res, 200, { n, result, tookMs: Math.round(performance.now() - startedAt) });
}

// path -> (method -> handler)
const routes = new Map([
  ['/health', new Map([['GET', handleHealth]])],
  ['/echo', new Map([['POST', handleEcho]])],
  ['/cpu-sync', new Map([['GET', handleCpuSync]])],
  ['/cpu-worker', new Map([['GET', handleCpuWorker]])],
]);

async function handleRequest(req, res) {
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