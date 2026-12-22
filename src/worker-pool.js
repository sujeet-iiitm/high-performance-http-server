import { Worker } from 'node:worker_threads';

export class QueueFullError extends Error {
  constructor() {
    super('Worker queue is full');
    this.name = 'QueueFullError';
  }
}

export class WorkerPool {
  #file;
  #maxQueue;
  #closing = false;
  #all = new Set();       // every live worker
  #idle = [];             // workers with no job
  #queue = [];            // waiting jobs: { payload, resolve, reject }
  #running = new Map();   // worker -> job it is executing

  constructor({ file, size, maxQueue }) {
    this.#file = file;
    this.#maxQueue = maxQueue;
    for (let i = 0; i < size; i++) this.#spawn();
  }

  get stats() {
    return { workers: this.#all.size, busy: this.#running.size, queued: this.#queue.length };
  }

  run(payload) {
    if (this.#closing) return Promise.reject(new Error('Pool is closing'));
    return new Promise((resolve, reject) => {
      if (this.#idle.length === 0 && this.#queue.length >= this.#maxQueue) {
        return reject(new QueueFullError()); // overload policy: shed load
      }
      this.#queue.push({ payload, resolve, reject });
      this.#dispatch();
    });
  }

  #dispatch() {
    while (this.#queue.length > 0 && this.#idle.length > 0) {
      const worker = this.#idle.pop();
      const job = this.#queue.shift();
      this.#running.set(worker, job);
      worker.postMessage(job.payload);
    }
  }

  #spawn() {
    const worker = new Worker(this.#file);
    this.#all.add(worker);
    this.#idle.push(worker);

    worker.on('message', (result) => {
      const job = this.#running.get(worker);
      this.#running.delete(worker);
      job?.resolve(result);
      this.#idle.push(worker);
      this.#dispatch();
    });

    worker.on('error', (err) => {
      const job = this.#running.get(worker);
      this.#running.delete(worker);
      job?.reject(err); // 'exit' fires right after
    });

    worker.on('exit', () => {
      this.#all.delete(worker);
      this.#idle = this.#idle.filter((w) => w !== worker);
      const job = this.#running.get(worker);
      if (job) {
        this.#running.delete(worker);
        job.reject(new Error('Worker exited unexpectedly'));
      }
      if (!this.#closing) {
        this.#spawn(); // replace the dead worker
        this.#dispatch();
      }
    });
  }

  async close() {
    this.#closing = true;
    for (const job of this.#queue) job.reject(new Error('Pool is closing'));
    this.#queue = [];
    await Promise.all([...this.#all].map((w) => w.terminate()));
  }
}