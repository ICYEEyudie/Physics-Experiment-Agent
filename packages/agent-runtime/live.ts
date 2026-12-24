import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { CodexNativeProvider } from './codex-native.ts';
import { AUTOMATIC_STATUS, idPattern } from './codex-protocol.ts';
import { LlmClient, LlmError, llmConfiguration } from './llm-client.ts';
import { LiveLlmProvider } from './live-provider.ts';

const route = '/api/codex-native/requests';
const validId = new RegExp(idPattern);
const loopbackHost = /^(127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/;
const maxBodyBytes = 96_000;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const deadline = setTimeout(() => request.destroy(new Error('Request body timeout.')), 5000);
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const bytes of request) {
      const buffer = Buffer.from(bytes);
      length += buffer.length;
      if (length > maxBodyBytes) throw new Error('Request is too large.');
      chunks.push(buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { clearTimeout(deadline); }
}

function respond(response: ServerResponse, status: number, body: unknown) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
  response.end(JSON.stringify(body));
}

export function liveAssistant(): Plugin {
  const provider = new CodexNativeProvider();
  let active = 0;
  let liveActive = 0;
  let api: LiveLlmProvider | undefined;
  function liveProvider() {
    if (!api) {
      const config = llmConfiguration();
      if (!config) throw new LlmError('Live LLM is not configured on the server.', 503, 'NOT_CONFIGURED');
      const root = 'runtime/live-llm';
      api = new LiveLlmProvider(root, new LlmClient(config, root + '/calls'));
    }
    return api;
  }
  const handler = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const pathname = request.url?.split('?')[0] ?? '/';
    const liveRoute = pathname === '/api/live-llm/execute' || pathname === '/api/live-llm/status' || pathname === '/api/live-llm/recover';
    if (pathname !== route && !pathname.startsWith(route + '/') && pathname !== '/api/assistant/plan' && !liveRoute) return next();
    const host = request.headers.host ?? '';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') ||
        !loopbackHost.test(host) ||
        (request.headers.origin && request.headers.origin !== `http://${host}`) ||
        request.headers['sec-fetch-site'] === 'cross-site') {
      return respond(response, 403, { error: 'Use the local same-origin lab.' });
    }
    if (liveRoute) {
      if (pathname === '/api/live-llm/status') {
        if (request.method !== 'GET') return respond(response, 405, { error: 'Use GET.' });
        try {
          const client = liveProvider().client;
          const remaining = Math.max(0, client.config.budget - (await client.calls()).length);
          return respond(response, 200, { status: remaining ? 'CONFIGURED' : 'BUDGET_EXHAUSTED',
            provider: 'Crazyrouter', model: client.config.model, remaining });
        } catch {
          return respond(response, 200, { status: 'NOT_CONFIGURED' });
        }
      }
      if (request.method !== 'POST') return respond(response, 405, { error: 'Use POST.' });
      if (request.headers['content-type']?.split(';')[0] !== 'application/json' ||
          Number(request.headers['content-length']) > maxBodyBytes) {
        return respond(response, 400, { error: 'Use a bounded JSON request.' });
      }
      if (liveActive >= 2) return respond(response, 429, { error: 'Live LLM concurrency limit reached.' });
      const controller = new AbortController();
      const cancel = () => { if (!response.writableEnded) controller.abort(); };
      response.once('close', cancel);
      liveActive++;
      try {
        const provider = liveProvider();
        const input = await readJson(request);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(105000)]);
        let result;
        if (pathname.endsWith('/recover')) {
          if (!input || typeof input !== 'object' || Object.keys(input).sort().join(',') !== 'requestId,sessionId' ||
              !('requestId' in input) || typeof input.requestId !== 'string' || !validId.test(input.requestId) ||
              !('sessionId' in input) || typeof input.sessionId !== 'string' || !validId.test(input.sessionId)) {
            return respond(response, 400, { error: 'Invalid Live LLM recovery request.' });
          }
          result = await provider.recover(input.requestId, input.sessionId, signal);
        } else result = await provider.execute(input, signal);
        respond(response, 200, result);
      } catch (error) {
        if (error instanceof LlmError) {
          respond(response, error.status, { error: error.message, status: error.code,
            requestId: 'requestId' in error ? error.requestId : undefined });
        } else respond(response, 400, { error: 'Unable to process the Live LLM request.', status: 'INVALID_REQUEST' });
      } finally {
        response.off('close', cancel);
        liveActive--;
      }
      return;
    }
    if (pathname === '/api/assistant/plan') return respond(response, 200,
      { status: 'NOT_RUN', automaticBridge: AUTOMATIC_STATUS, error: 'Codex-native Automatic Bridge is unavailable. Choose Codex-native Session.' });
    if (active >= 4) return respond(response, 429, { error: 'Local request limit reached. Try again.' });
    active++;
    try {
      if (pathname === route && request.method === 'POST') {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json' ||
            Number(request.headers['content-length']) > maxBodyBytes) {
          return respond(response, 400, { error: 'Use a bounded JSON request.' });
        }
        const created = await provider.create(await readJson(request));
        return respond(response, 201, { requestId: created.requestId, sessionId: created.sessionId, status: 'WAITING_FOR_CODEX' });
      }
      if (request.method !== 'GET') return respond(response, 405, { error: 'Use POST to create or GET to inspect a request.' });
      const id = pathname.slice(route.length + 1);
      const session = request.headers['x-lab-session'];
      if (!validId.test(id) || typeof session !== 'string' || !validId.test(session) ||
          (await provider.read<{ sessionId: string }>('requests', id))?.sessionId !== session) {
        return respond(response, 404, { error: 'Request not found in this session.' });
      }
      const record = await provider.status(id);
      if (!record) return respond(response, 404, { error: 'Request not found.' });
      respond(response, 200, { requestId: id, question: record.request.question, status: record.status,
        plan: record.response?.plan, evidence: record.execution?.evidence, explanation: record.explanation,
        state: record.execution?.status === 'VERIFIED' ? record.execution.state : undefined,
        error: record.error ?? (record.response?.plan.outcome !== 'ready' ? record.response?.plan.message : undefined) });
    } catch (error) {
      respond(response, 400, { error: error instanceof Error ? error.message : 'Local request failed.' });
    } finally { active--; }
  };
  return { name: 'physics-codex-session', configureServer(server) { server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); } };
}
