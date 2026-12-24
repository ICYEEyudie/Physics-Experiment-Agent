import type { Batch, LabConfig } from '../../../packages/model-registry/lab.ts';
import type { WorkerResponse } from './worker.ts';

export class Calculator {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private nextId = 0;
  private pending = new Map<number, { resolve: (batch: Batch) => void; reject: (error: Error) => void }>();

  constructor() {
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const reply = event.data;
      const pending = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if (reply.ok) pending?.resolve(reply.batch);
      else pending?.reject(new Error(reply.error));
    };
    this.worker.onerror = event => this.failAll(new Error(event.message || 'Calculation worker stopped.'));
  }

  run(config: LabConfig) {
    return new Promise<Batch>((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ id, config });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  dispose() {
    this.worker.terminate();
    this.failAll(new Error('Calculation cancelled.'));
  }
  private failAll(error: Error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
