import { parentPort } from 'node:worker_threads';

function fibonacci(n) {
  return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2);
}

parentPort.on('message', ({ id, n }) => {
  parentPort.postMessage({ id, result: fibonacci(n) });
});