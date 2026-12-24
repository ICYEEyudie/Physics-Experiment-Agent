import { parentPort, workerData } from 'node:worker_threads';
import { runLab, type Batch } from '../model-registry/lab.ts';
import { executePlan, type ExecutionState } from './executor.ts';
import type { SessionResponse } from './codex-protocol.ts';

const { response, question, state }: { response: SessionResponse; question: string; state: ExecutionState } = workerData;
const runs: Batch[] = [];
try {
  const start = performance.now();
  const result = await executePlan(response.plan, question, state, config => {
    const batch = runLab(config);
    runs.push(batch);
    return batch;
  });
  const { history, ...after } = result.state;
  parentPort!.postMessage({ state: after, evidence: result.evidence, runs, executionMs: performance.now() - start });
} catch (error) {
  parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) });
}
