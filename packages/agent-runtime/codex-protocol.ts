import Ajv from 'ajv';
import type { ActionPlan } from './actions.ts';
import { actionPlanSchema, parsePlan } from './actions.ts';
import type { ExecutionState, View } from './executor.ts';
import type { LabConfig } from '../model-registry/lab.ts';

export const AUTOMATIC_STATUS = 'UNAVAILABLE';
export const SESSION_MODE = 'Codex-native Session';
export const LIVE_MODE = 'Live LLM';
export const idPattern = '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
const id = { type: 'string', pattern: idPattern };
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const object = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: 'object', additionalProperties: false, properties, required });
const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
const provenance = object({
  model: text(100), codexSessionId: nullable(text(150)), sessionLabel: text(150),
  configuration: object({ surface: text(100), reasoningEffort: nullable(text(80)), platformModelId: nullable(text(100)) }),
});

export interface Provenance {
  model: string; codexSessionId: string | null; sessionLabel: string;
  configuration: { surface: string; reasoningEffort: string | null; platformModelId: string | null };
}
export interface RequestInput {
  question: string; sessionId: string; config: LabConfig; currentRunId: string | null;
  parentRequestId?: string | null; view: View;
}
export interface SessionResponse {
  requestId: string;
  provenance: Provenance;
  intent: 'execute' | 'reject' | 'clarify' | 'generate-model';
  plan: ActionPlan;
}
export interface SessionExplanation {
  requestId: string; provenance: Provenance; text: string;
  citations: { runId: string; path: string }[];
}
export interface SessionRequest {
  version: '1.0'; provider: typeof SESSION_MODE | typeof LIVE_MODE; requestId: string; sessionId: string;
  createdAt: string; question: string; modelId: string; parameters: Record<string, number>;
  initialConditions: Record<string, number>; currentRunId: string; browserRunId: string | null;
  context: { config: LabConfig; view: View; parentRequestId: string | null; historyRunIds: string[] };
  availableActions: string[]; models: unknown; actionPlanSchema: typeof actionPlanSchema;
}

const ajv = new Ajv({ ownProperties: true });
const request = ajv.compile<RequestInput>(object({
  question: text(1200), sessionId: id, currentRunId: nullable(id), parentRequestId: nullable(id),
  config: object({
    selected: text(80), comparison: nullable(text(80)), specs: {
      type: 'object', minProperties: 1, maxProperties: 40,
      propertyNames: { pattern: '^[a-z][a-z0-9_]{0,79}$' }, additionalProperties: { type: 'object' },
    },
    control: object({ key: text(80), value: { type: 'number' }, id }),
  }, ['selected', 'comparison', 'specs']),
  view: object({ time: { type: 'number', minimum: 0 }, speed: { enum: [0.25, 0.5, 1, 1.5, 2, 4] }, playing: { type: 'boolean' } }),
}, ['question', 'sessionId', 'config', 'currentRunId', 'view']));
const response = ajv.compile<SessionResponse>(object({
  requestId: id, provenance, intent: { enum: ['execute', 'reject', 'clarify', 'generate-model'] }, plan: actionPlanSchema,
}));
const explanation = ajv.compile<SessionExplanation>(object({
  requestId: id, provenance, text: text(8000), citations: { type: 'array', minItems: 1, maxItems: 30,
    items: object({ runId: id, path: { type: 'string', maxLength: 100,
      pattern: '^(trace\\.(summary|events|samples)|spec\\.(initial|parameters|solver))(?:\\.[A-Za-z0-9_]+)+$' } }) },
}));

export function parseRequest(value: unknown): RequestInput {
  if (!request(value) || !value.question.trim()) throw new Error('Invalid Codex session request.');
  return value;
}
export function parseResponse(value: unknown): SessionResponse {
  if (!response(value)) throw new Error('Invalid Codex response or ActionPlan schema.');
  const plan = parsePlan(value.plan);
  const expected = { execute: 'ready', reject: 'unsupported', clarify: 'clarify', 'generate-model': 'unsupported' } as const;
  if (plan.outcome !== expected[value.intent]) throw new Error('Codex intent and ActionPlan outcome disagree.');
  return value;
}
export function parseExplanation(value: unknown): SessionExplanation {
  if (!explanation(value) || !value.text.trim()) throw new Error('Invalid Codex explanation.');
  return value;
}

export const availableActions = ['create', 'selectModel', 'comparison', 'controlledComparison', 'setParameter', 'setInitial',
  'modifyParameter', 'setSolver', 'run', 'play', 'pause', 'seek', 'setSpeed', 'query', 'compareHistory', 'explain'];

export interface SessionExecution {
  requestId: string; status: 'VERIFIED' | 'CLARIFY' | 'REJECTED' | 'MODEL_GENERATION_REQUIRED';
  contract: 'PASS'; executionMs: number; executedAt: string;
  state: Omit<ExecutionState, 'history'>;
  evidence: import('./evidence.ts').EvidencePacket;
  runs: import('../model-registry/lab.ts').Batch[];
}
