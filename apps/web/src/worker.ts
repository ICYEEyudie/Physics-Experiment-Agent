import { runLab, type Batch, type LabConfig } from '../../../packages/model-registry/lab.ts';

export type WorkerRequest = { id: number; config: LabConfig };
export type WorkerResponse = { id: number; ok: true; batch: Batch } | { id: number; ok: false; error: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, config } = event.data;
  let response: WorkerResponse;
  try {
    response = { id, ok: true, batch: runLab(config) };
  } catch (error) {
    response = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
