export class CircuitOpenError extends Error {
  constructor() {
    super('Circuit is open');
    this.name = 'CircuitOpenError';
  }
}

export class CircuitBreaker {
  #failureThreshold;
  #resetTimeoutMs;
  #now;
  #state = 'CLOSED';
  #failures = 0;
  #openedAt = 0;
  #probeInFlight = false;

  constructor({ failureThreshold = 3, resetTimeoutMs = 5000, now = () => Date.now() } = {}) {
    this.#failureThreshold = failureThreshold;
    this.#resetTimeoutMs = resetTimeoutMs;
    this.#now = now;
  }

  get state() {
    return this.#state;
  }

  async call(fn) {
    if (this.#state === 'OPEN') {
      if (this.#now() - this.#openedAt < this.#resetTimeoutMs) throw new CircuitOpenError();
      this.#state = 'HALF_OPEN';
    }
    if (this.#state === 'HALF_OPEN') {
      if (this.#probeInFlight) throw new CircuitOpenError(); // sirf ek test call
      this.#probeInFlight = true;
    }

    const wasProbe = this.#state === 'HALF_OPEN';
    try {
      const result = await fn();
      this.#onSuccess();
      return result;
    } catch (err) {
      this.#onFailure();
      throw err;
    } finally {
      if (wasProbe) this.#probeInFlight = false;
    }
  }

  #onSuccess() {
    this.#failures = 0;
    this.#state = 'CLOSED';
  }

  #onFailure() {
    this.#failures += 1;
    if (this.#state === 'HALF_OPEN' || this.#failures >= this.#failureThreshold) {
      this.#state = 'OPEN';
      this.#openedAt = this.#now();
    }
  }
}