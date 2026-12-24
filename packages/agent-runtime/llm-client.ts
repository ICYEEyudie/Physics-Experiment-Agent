import { readFileSync } from 'node:fs';
import { link, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';

export interface LlmConfig { base: string; model: string; key: string; budget: number; timeoutMs: number }
export interface Message { role: 'system' | 'user' | 'assistant'; content: string }
type Format = 'json_schema' | 'json_object' | 'text';
type Stage = 'plan' | 'explanation' | 'prompt-only';
type Usage = { input: number | null; output: number | null; total: number | null };
export interface CallReceipt {
  slot: number; requestId: string; startedAt: string; stage: Stage; configuredModel: string;
  responseModel: string | null; responseId: string | null; systemFingerprint: string | null;
  provider: 'Crazyrouter'; endpoint: string; httpStatus: number | null; configuration: Record<string, unknown>;
  inputSha256: string; outputSha256: string | null; content: string | null;
  rawResponse: unknown; elapsedMs: number | null; usage: Usage; error: string | null;
}

const disabled = (env: NodeJS.ProcessEnv) => env.LLM_OFFLINE === '1';
const officialBases = new Set(['https://api.crazyrouter.com/v1', 'https://cn.crazyrouter.com/v1']);
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export function llmConfiguration(env = process.env, file = '.env.local'): LlmConfig | null {
  if (disabled(env)) return null;
  let local: NodeJS.ProcessEnv = {};
  try { local = parseEnv(readFileSync(file, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const get = (key: string) => (env[key] ?? local[key])?.trim();
  const key = get('LLM_API_KEY');
  const base = get('LLM_BASE_URL')?.replace(/\/$/, '');
  const model = get('LLM_MODEL');
  const budget = Number(get('LLM_CALL_BUDGET'));
  const timeoutMs = Number(get('LLM_TIMEOUT_MS') ?? 30000);
  if (!key || !base || !model || !Number.isSafeInteger(budget) || budget < 1) return null;
  if (!officialBases.has(base) || !/^[A-Za-z0-9_.:/-]{1,100}$/.test(model) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 90000) {
    throw new LlmError('Invalid server Live LLM configuration.', 503, 'CONFIGURATION');
  }
  return { key, base, model, budget, timeoutMs };
}

export class LlmError extends Error {
  readonly status: number;
  readonly code: string;
  readonly receipt?: CallReceipt;
  constructor(message: string, status: number, code: string, receipt?: CallReceipt) {
    super(message);
    this.status = status;
    this.code = code;
    this.receipt = receipt;
  }
}

const absentUsage = (): Usage => ({ input: null, output: null, total: null });
const finiteCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
export function sanitize<T>(value: T, key: string): T {
  const clean = (text: string) => (key ? text.replaceAll(key, '[REDACTED]') : text)
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]');
  if (typeof value === 'string') return clean(value) as T;
  if (Array.isArray(value)) return value.map(item => sanitize(item, key)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([name, item]) => [clean(name), sanitize(item, key)])) as T;
  return value;
}

async function boundedBody(response: Response, signal: AbortSignal) {
  const body = response.body?.getReader();
  if (!body) return '';
  const abort = () => { void body.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  let bytes = 0;
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      signal.throwIfAborted();
      const item = await body.read();
      signal.throwIfAborted();
      if (item.done) return text + decoder.decode();
      bytes += item.value.length;
      if (bytes > 256_000) throw new LlmError('Provider response exceeds the size limit.', 502, 'UPSTREAM_SIZE');
      text += decoder.decode(item.value, { stream: true });
    }
  } finally {
    signal.removeEventListener('abort', abort);
    await body.cancel().catch(() => {});
  }
}

export class LlmClient {
  readonly config: LlmConfig;
  readonly ledger: string;
  private readonly transport: typeof fetch;
  constructor(config: LlmConfig, ledger: string, transport = fetch) {
    this.config = config;
    this.ledger = ledger;
    this.transport = transport;
  }

  private async reserve(receipt: CallReceipt) {
    await mkdir(this.ledger, { recursive: true, mode: 0o700 });
    const temp = join(this.ledger, '.' + crypto.randomUUID());
    try {
      const limit = this.config.budget;
      for (let slot = 1; slot <= limit; slot++) {
        const path = join(this.ledger, String(slot).padStart(6, '0') + '.json');
        receipt.slot = slot;
        await writeFile(temp, JSON.stringify(receipt), { mode: 0o600 });
        try { await link(temp, path); return path; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      }
      throw new LlmError('Live LLM generation budget exhausted.', 429, 'BUDGET');
    } finally { await rm(temp, { force: true }); }
  }

  async calls(): Promise<CallReceipt[]> {
    const files = await readdir(this.ledger).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(files.filter(name => /^\d{6,}\.json$/.test(name)).sort()
      .map(async name => JSON.parse(await readFile(join(this.ledger, name), 'utf8')) as CallReceipt));
  }

  async generate(requestId: string, stage: Stage, messages: Message[], options: {
    format?: Format; schema?: object; signal?: AbortSignal;
  } = {}): Promise<CallReceipt> {
    const { model, base, key, timeoutMs } = this.config;
    const endpoint = base + '/chat/completions';
    const format = options.format ?? 'text';
    const reasoning = /^gpt-5(?:[.-]|$)/.test(model) ? { reasoning_effort: 'low' } : {};
    const configuration = { model, ...reasoning, max_completion_tokens: 1800, stream: false, n: 1 };
    const request = JSON.stringify({ ...configuration, messages: sanitize(messages, key),
      ...(format === 'text' ? {} : { response_format: format === 'json_schema' ?
        { type: format, json_schema: { name: stage, strict: true, schema: options.schema } } : { type: format } }) });
    if (Buffer.byteLength(request) > 68_000) throw new LlmError('Provider input is too large.', 400, 'INPUT_SIZE');
    options.signal?.throwIfAborted();
    const receipt: CallReceipt = { slot: 0, requestId, stage, startedAt: new Date().toISOString(),
      configuredModel: model, provider: 'Crazyrouter', endpoint, configuration: { ...configuration, format },
      responseModel: null, responseId: null, systemFingerprint: null, content: null, rawResponse: null, httpStatus: null,
      elapsedMs: null, inputSha256: digest(request), outputSha256: null, usage: absentUsage(), error: 'INCOMPLETE' };
    const path = await this.reserve(receipt);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const began = performance.now();
    try {
      const response = await this.transport(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: request, signal, redirect: 'error',
      });
      receipt.httpStatus = response.status;
      const raw = await boundedBody(response, signal);
      let payload;
      try { payload = sanitize(JSON.parse(raw), key); }
      catch { payload = sanitize(raw, key); }
      receipt.rawResponse = payload;
      receipt.outputSha256 = digest(JSON.stringify(payload));
      const field = (value: unknown) => typeof value === 'string' ? value : null;
      receipt.responseModel = field(payload?.model);
      receipt.responseId = field(payload?.id);
      receipt.systemFingerprint = field(payload?.system_fingerprint);
      receipt.usage = { input: finiteCount(payload?.usage?.prompt_tokens), output: finiteCount(payload?.usage?.completion_tokens),
        total: finiteCount(payload?.usage?.total_tokens) };
      if (!response.ok) {
        const upstreamCode = response.status === 400 && format === 'json_schema' &&
          /json_schema|response_format|structured.output/i.test(JSON.stringify(payload)) ? 'SCHEMA_FORMAT' : 'UPSTREAM_HTTP';
        const status = [401, 403, 429].includes(response.status) ? response.status : 502;
        throw new LlmError(`Crazyrouter returned HTTP ${response.status}.`, status, upstreamCode, receipt);
      }
      const choice = payload?.choices?.[0];
      receipt.content = field(choice?.message?.content);
      if (!receipt.content?.trim() || choice?.finish_reason === 'length' || choice?.message?.refusal ||
          choice?.message?.tool_calls?.length) {
        throw new LlmError('Crazyrouter did not return a complete text response.', 502, 'UPSTREAM_RESPONSE', receipt);
      }
      receipt.error = null;
      return receipt;
    } catch (error) {
      const mapped = options.signal?.aborted ? new LlmError('Request cancelled.', 499, 'CANCELLED', receipt) :
        timeout.aborted ? new LlmError('Crazyrouter request timed out.', 504, 'TIMEOUT', receipt) :
          error instanceof LlmError ? error : new LlmError('Unable to reach Crazyrouter.', 502, 'NETWORK', receipt);
      receipt.error = mapped.code;
      throw mapped;
    } finally {
      receipt.elapsedMs = Math.round(performance.now() - began);
      const temp = path + '.' + crypto.randomUUID();
      await writeFile(temp, JSON.stringify(receipt), { mode: 0o600, flag: 'wx' });
      await rename(temp, path);
    }
  }
}
