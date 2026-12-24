export function callDownstream({ delayMs, shouldFail = false, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      if (shouldFail) reject(new Error('Downstream failed'));
      else resolve({ data: 'downstream ok' });
    }, delayMs);

    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}