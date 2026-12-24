import { mkdir, readFile, readdir, link, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Worker } from 'node:worker_threads';
import { actionPlanSchema } from './actions.ts';
import { listModels, validateSpec } from '../model-registry/index.ts';
import { runLab, viewEnd, type Batch } from '../model-registry/lab.ts';
import type { ExecutionState } from './executor.ts';
import { availableActions, idPattern, parseExplanation, parseRequest, parseResponse, SESSION_MODE,
  type SessionExecution, type SessionRequest } from './codex-protocol.ts';

const dirs = ['requests', 'responses', 'execution-results', 'explanations', 'snapshots', 'attempts', 'locks'] as const;
type Dir = typeof dirs[number];
const validId = new RegExp(idPattern);
const modelList = () => listModels().filter(model => model.status === 'validated');
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const intentStatus = { execute: 'VERIFIED', reject: 'REJECTED', clarify: 'CLARIFY', 'generate-model': 'MODEL_GENERATION_REQUIRED' } as const;
const leaseMs = 60_000;

export class CodexNativeProvider {
  readonly root: string;

  private readonly mode: SessionRequest['provider'];
  constructor(root = 'runtime/codex-native', mode: SessionRequest['provider'] = SESSION_MODE) {
    this.root = resolve(root);
    this.mode = mode;
  }

  private file(dir: Dir, id: string) {
    if (!validId.test(id)) throw new Error('Invalid request ID.');
    return join(this.root, dir, id + '.json');
  }

  async read<T>(dir: Dir, id: string): Promise<T | null> {
    try { return JSON.parse(await readFile(this.file(dir, id), 'utf8')) as T; }
    catch (error) { if (isMissing(error)) return null; throw error; }
  }

  private async save(dir: Dir, id: string, value: unknown, raw?: string) {
    await mkdir(join(this.root, dir), { recursive: true, mode: 0o700 });
    const target = this.file(dir, id);
    const temp = target + '.' + crypto.randomUUID();
    try {
      await writeFile(temp, raw ?? JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      await link(temp, target);
    } finally { await rm(temp, { force: true }); }
  }

  async create(raw: unknown, requestId: string = crypto.randomUUID()): Promise<SessionRequest> {
    const { question, sessionId, config, currentRunId, parentRequestId = null, view } = parseRequest(raw);
    const models = modelList();
    for (const [key, spec] of Object.entries(config.specs)) {
      if (!models.some(model => model.id === key) || validateSpec(spec).model.id !== key) {
        throw new Error('Session plans require registered, validated specs.');
      }
    }
    if (!Object.hasOwn(config.specs, config.selected) ||
        (config.comparison && !Object.hasOwn(config.specs, config.comparison)) ||
        (config.comparison && config.control)) throw new Error('Invalid lab configuration.');

    let parent: SessionExecution | null = null;
    let parentSnapshot: ExecutionState | null = null;
    if (parentRequestId) {
      const request = await this.read<SessionRequest>('requests', parentRequestId);
      if (request?.sessionId !== sessionId) throw new Error('Parent request belongs to a different session.');
      parent = await this.read<SessionExecution>('execution-results', parentRequestId);
      if (parent?.status !== 'VERIFIED') throw new Error('Apply the verified parent before creating a follow-up.');
      parentSnapshot = await this.read<ExecutionState>('snapshots', parentRequestId);
    }
    const prior = parent?.state.batch;
    const reuse = prior && prior.id === currentRunId && isDeepStrictEqual(prior.config, config);
    const batch = reuse ? prior : runLab(config);
    const candidates = [batch, ...(parent ? [...parent.runs].reverse() : []), ...(parentSnapshot?.history ?? [])];
    const history = [...new Map(candidates.map(item => [item.id, item])).values()].slice(0, 12);
    const state = { config, batch, history, view: { ...view, time: Math.min(view.time, viewEnd(batch)), playing: false } };
    const primary = config.specs[config.selected];
    const request: SessionRequest = { version: '1.0', provider: this.mode, requestId, sessionId,
      createdAt: new Date().toISOString(), question, modelId: config.selected, parameters: primary.parameters,
      initialConditions: primary.initial, currentRunId: batch.id, browserRunId: currentRunId,
      context: { config, view: state.view, parentRequestId, historyRunIds: history.flatMap(item => item.runs.map(run => run.trace.runId)) },
      availableActions, models, actionPlanSchema };
    // The immutable request becomes visible only after its snapshot is durable.
    await this.save('snapshots', request.requestId, state);
    await this.save('requests', request.requestId, request);
    return request;
  }

  async submit(id: string, raw: string) {
    const response = parseResponse(JSON.parse(raw));
    if (response.requestId !== id || !await this.read('requests', id)) throw new Error('Response does not match a known request.');
    await this.save('responses', id, response, raw);
    return response;
  }

  async execute(id: string, timeoutMs = 15_000, signal?: AbortSignal): Promise<SessionExecution> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new Error('Timeout must be between 1 and 30,000 ms.');
    const request = await this.read<SessionRequest>('requests', id);
    const state = await this.read<ExecutionState>('snapshots', id);
    const raw = await this.read('responses', id);
    if (!request || !state || !raw) throw new Error('A request, snapshot and Codex response are required.');
    const response = parseResponse(raw);
    if (response.requestId !== id) throw new Error('Response does not match the request.');
    const existing = await this.read<SessionExecution>('execution-results', id);
    if (existing) return existing;
    signal?.throwIfAborted();
    const lock = this.file('locks', id);
    await mkdir(join(this.root, 'locks'), { recursive: true, mode: 0o700 });
    await this.acquire(lock);
    const beganAt = new Date().toISOString();
    try {
      const current = await this.read<SessionExecution>('execution-results', id);
      if (current) return current;
      const result = await new Promise<Pick<SessionExecution, 'state' | 'evidence' | 'runs' | 'executionMs'>>((accept, reject) => {
        const worker = new Worker(new URL('./codex-worker.ts', import.meta.url), { workerData: { response, question: request.question, state } });
        const cancel = () => { void worker.terminate(); reject(new Error('Execution cancelled.')); };
        const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
        const timer = setTimeout(() => { void worker.terminate(); reject(new Error('Execution timed out. Retry the same request.')); }, timeoutMs);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
        worker.once('message', result => {
          cleanup();
          if (result.error) reject(new Error(result.error));
          else accept(result);
        });
        worker.once('error', error => { cleanup(); reject(error); });
        worker.once('exit', code => { cleanup(); reject(new Error(`Execution worker exited (${code}).`)); });
      });
      const execution: SessionExecution = { ...result, requestId: id, status: intentStatus[response.intent], contract: 'PASS',
        executedAt: new Date().toISOString() };
      signal?.throwIfAborted();
      await this.save('execution-results', id, execution);
      return execution;
    } catch (error) {
      // Preserve one receipt per failed attempt. A retry can still publish a successful result.
      await this.save('attempts', crypto.randomUUID(), { requestId: id, beganAt, endedAt: new Date().toISOString(),
        contract: 'PASS', error: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally { await rm(lock, { force: true }); }
  }

  private async acquire(lock: string) {
    try { await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // A crashed process leaves an exclusive marker. Only reclaim an expired lease from a dead PID.
      const pid = Number(await readFile(lock, 'utf8'));
      if (Date.now() - (await stat(lock)).mtimeMs <= leaseMs || !Number.isSafeInteger(pid) || pid <= 0) {
        throw new Error('Request is already executing.');
      }
      try { process.kill(pid, 0); }
      catch (check) {
        if ((check as NodeJS.ErrnoException).code === 'ESRCH') {
          // Serialize reclaimers without unlinking any live executor's marker.
          const recovery = lock + '.recover';
          await mkdir(recovery);
          try {
            if (Number(await readFile(lock, 'utf8')) === pid) await rm(lock);
            await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
          } finally { await rm(recovery, { recursive: true }); }
          return;
        }
        throw check;
      }
      throw new Error('Request is already executing.');
    }
  }

  async importExplanation(id: string, raw: string) {
    const explanation = parseExplanation(JSON.parse(raw));
    const execution = await this.read<SessionExecution>('execution-results', id);
    const snapshot = await this.read<ExecutionState>('snapshots', id);
    if (explanation.requestId !== id || execution?.status !== 'VERIFIED' || !snapshot) {
      throw new Error('An explanation requires a matching verified execution.');
    }
    const runs = [...execution.runs, ...snapshot.history].flatMap(batch => batch.runs);
    for (const citation of explanation.citations) {
      const run = runs.find(run => run.trace.runId === citation.runId && run.verification.status === 'PASS');
      const value = citation.path.split('.').reduce<unknown>((item, key) =>
        item !== null && typeof item === 'object' && Object.hasOwn(item, key) ? (item as Record<string, unknown>)[key] : undefined, run);
      if (value === undefined || (value !== null && typeof value !== 'number')) {
        throw new Error('Citation must resolve to a verified scalar or null measurement.');
      }
    }
    await this.save('explanations', id, explanation, raw);
    return explanation;
  }

  private async files(dir: Dir) {
    return (await readdir(join(this.root, dir)).catch(error => {
      if (isMissing(error)) return [];
      throw error;
    })).filter(name => validId.test(name.slice(0, -5)) && name.endsWith('.json')).sort();
  }

  async status(id: string) {
    const request = await this.read<SessionRequest>('requests', id);
    if (!request) return null;
    const execution = await this.read<SessionExecution>('execution-results', id);
    const response = await this.read<ReturnType<typeof parseResponse>>('responses', id);
    const explanation = await this.read<ReturnType<typeof parseExplanation>>('explanations', id);
    const executing = await stat(this.file('locks', id)).then(record => Date.now() - record.mtimeMs <= leaseMs,
      error => { if (isMissing(error)) return false; throw error; });
    const attempts = await Promise.all((await this.files('attempts')).map(file =>
      this.read<{ requestId: string; error: string; endedAt: string }>('attempts', file.slice(0, -5))));
    const lastError = attempts.filter(attempt => attempt?.requestId === id)
      .sort((a, b) => b!.endedAt.localeCompare(a!.endedAt))[0]?.error;
    const status = execution?.status ?? (executing ? 'EXECUTING' : lastError ? 'EXECUTION_FAILED' :
      response ? 'READY_TO_EXECUTE' : 'WAITING_FOR_CODEX');
    return { request, response, status, execution, explanation, error: execution ? undefined : lastError };
  }

  async list() {
    return Promise.all((await this.files('requests')).map(async file => {
      const record = await this.status(file.slice(0, -5));
      return record && { requestId: record.request.requestId, question: record.request.question,
        sessionId: record.request.sessionId, status: record.status, awaitingExplanation: record.status === 'VERIFIED' && !record.explanation };
    }));
  }
}
