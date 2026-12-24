import Ajv from 'ajv';
import type { ExperimentSpec, SceneSpec, SimulationTrace, ValidationReport } from './types.ts';

const number = { type: 'number' };
const time = { type: 'number', minimum: 0 };
const text = { type: 'string', minLength: 1, maxLength: 1200 };
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$' };
const version = { type: 'string', pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+$' };
const nullableNumber = { type: ['number', 'null'] };
const list = (items: object, minItems = 0, maxItems = 120) => ({ type: 'array', items, minItems, maxItems });
const map = (value: object) => ({
  type: 'object', propertyNames: { pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,79}$' },
  additionalProperties: value, maxProperties: 120,
});
const object = (properties: Record<string, object>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const model = object({ id, version });
const vector = list(number, 3, 3);
const binding = {
  ...object({ at: vector, terms: map(vector), rotation: object({ key: id, radial: vector, tangent: vector }) }),
  required: ['at', 'terms'],
};
const label = { type: 'string', maxLength: 1200 };
const schemas = {
  experimentSpec: object({
    id, question: text, model, parameters: map(number), initial: map(number), units: map(text),
    boundary: list(text, 1), assumptions: list(text, 1), goals: list(text, 1),
    measurements: list(id, 1),
    solver: object({ duration: { type: 'number', minimum: 0.05, maximum: 60 },
      step: { type: 'number', minimum: 0.001, maximum: 0.2 } }),
  }),
  simulationTrace: object({
    runId: id, experimentId: id, model,
    samples: list(object({ t: time, values: map(number) }), 1, 50001),
    events: list(object({ t: time, kind: id, values: map(number) }), 0, 20000),
    summary: map(nullableNumber), ended: { enum: ['duration', 'contact'] },
  }),
  sceneSpec: object({
    axes: { const: 'right-handed-y-up' }, metersToWorld: { type: 'number', exclusiveMinimum: 0 },
    camera: object({ target: vector, position: vector, span: { type: 'number', exclusiveMinimum: 0 } }),
    reference: { oneOf: [
      object({ kind: { const: 'height' }, max: { type: 'number', exclusiveMinimum: 0 } }),
      object({ kind: { enum: ['track', 'plane'] }, width: { type: 'number', exclusiveMinimum: 0 } }),
    ] },
    objects: list(object({
      id, label, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, position: binding,
      geometry: { oneOf: [
        object({ type: { enum: ['sphere', 'box'] }, size: list({ type: 'number', exclusiveMinimum: 0 }, 3, 3) }),
        object({ type: { const: 'orientedBox' }, size: list({ type: 'number', exclusiveMinimum: 0 }, 3, 3), rotationZ: number }),
        object({ type: { enum: ['spring', 'rod'] }, radius: { type: 'number', exclusiveMinimum: 0 }, from: binding, to: binding }),
      ] },
    }), 1),
    visible: list(id, 1),
  }),
  validationReport: object({
    runId: id, status: { enum: ['PASS', 'FAIL', 'NOT_RUN'] },
    checks: list(object({
      name: text, reference: nullableNumber, actual: nullableNumber, error: nullableNumber,
      tolerance: nullableNumber, status: { enum: ['PASS', 'FAIL', 'NOT_RUN'] }, reason: label,
    }), 1, 500),
  }),
};

export const protocolSchemas = Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [
  name, { $schema: 'http://json-schema.org/draft-07/schema#', ...schema },
]));
const ajv = new Ajv({ allErrors: true, strict: true, ownProperties: true });
export const protocol = {
  experimentSpec: ajv.compile<ExperimentSpec>(protocolSchemas.experimentSpec),
  simulationTrace: ajv.compile<SimulationTrace>(protocolSchemas.simulationTrace),
  sceneSpec: ajv.compile<SceneSpec>(protocolSchemas.sceneSpec),
  validationReport: ajv.compile<ValidationReport>(protocolSchemas.validationReport),
};
export function assertSchema<T>(validator: import('ajv').ValidateFunction<T>, value: unknown): asserts value is T {
  if (!validator(value)) throw new Error(ajv.errorsText(validator.errors, { dataVar: 'Input' }));
}
