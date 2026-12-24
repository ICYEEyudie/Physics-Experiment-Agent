import Ajv from 'ajv';
import { assertSchema } from '../contracts/schema.ts';
import type { Batch, LabConfig } from '../model-registry/lab.ts';
import { runLab } from '../model-registry/lab.ts';
import { getModel, makeSpec, updateSpec } from '../model-registry/index.ts';
import { observe } from '../agent-runtime/evidence.ts';
import { flag } from '../physics-core/checks.ts';

export interface ExperimentDesign {
  id: string;
  question: string;
  goal: string;
  modelId: string;
  law: string;
  equations: string[];
  assumptions: string[];
  boundary: string[];
  controls: string[];
  baseValues: Record<string, number>;
  observables: string[];
  comparison: {
    field: string; value: number; metric: string; expectation: 'increase' | 'decrease' | 'equal'; tolerance: number;
  } | null;
  acceptance: string[];
}
const text = { type: 'string', minLength: 1, maxLength: 1200 };
const identifier = { type: 'string', pattern: '^[a-z][a-z0-9_-]{1,63}$' };
const key = { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,79}$' };
const list = (item: object, minItems = 1) => ({ type: 'array', minItems, maxItems: 40, uniqueItems: true, items: item });
const numeric = { type: 'number' };
const object = (properties: Record<string, object>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export const experimentDesignSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  ...object({
    id: identifier, question: text, goal: text, modelId: identifier, law: text,
    equations: list(text), assumptions: list(text), boundary: list(text), controls: list(key, 0),
    baseValues: { type: 'object', propertyNames: key, additionalProperties: numeric, maxProperties: 40 },
    observables: list(key),
    comparison: { oneOf: [object({ field: key, value: numeric, metric: key,
      expectation: { enum: ['increase', 'decrease', 'equal'] }, tolerance: { type: 'number', minimum: 0 } }),
    { type: 'null' }] },
    acceptance: list(text),
  }),
};
const schema = new Ajv({ allErrors: true, strict: true, ownProperties: true }).compile<ExperimentDesign>(experimentDesignSchema);

export function designConfig(raw: unknown, preview = false): { design: ExperimentDesign; config: LabConfig } {
  assertSchema<ExperimentDesign>(schema, raw);
  const design = raw;
  const model = getModel(design.modelId);
  const primary = updateSpec(makeSpec(model.id, design.question), design.baseValues);
  primary.goals = [design.goal, ...primary.goals];
  if (design.observables.some(observable => !model.measurements.some(metric => metric.key === observable))) {
    throw new Error('Experiment designs require registered summary measurements.');
  }
  if (design.controls.some(key => !Object.hasOwn(primary.units, key))) throw new Error('Unknown controlled field.');
  primary.measurements = design.observables.slice();
  const config: LabConfig = { selected: model.id, comparison: null, specs: { [model.id]: primary }, ...(preview ? { preview } : {}) };
  if (design.comparison) {
    const { field, metric, value } = design.comparison;
    if (design.controls.includes(field) || !design.observables.includes(metric) ||
        !model.fields.some(entry => entry.key === field)) throw new Error('Specify a single editable comparison variable and an observed metric.');
    const existing = (primary.initial[field] ?? primary.parameters[field]);
    if (existing === value) throw new Error('The comparison value must differ from the baseline.');
    updateSpec(primary, { [field]: value });
    config.control = { key: field, value, id: crypto.randomUUID() };
  }
  return { design, config };
}

export function assessDesign(design: ExperimentDesign, batch: Batch) {
  const observations = batch.runs.flatMap(run => design.observables.map(key => observe(run, key, 0)));
  if (!design.comparison) return { observations, comparison: null, status: 'PASS' as const };
  const { metric, expectation, tolerance } = design.comparison;
  const baseline = observe(batch.runs[0], metric, 0);
  const variant = observe(batch.runs[1], metric, 0);
  const delta = baseline.value === null || variant.value === null ? null : variant.value - baseline.value;
  const observed = delta !== null && (expectation === 'increase' ? delta > tolerance :
    expectation === 'decrease' ? delta < -tolerance : Math.abs(delta) <= tolerance);
  const comparison = { baseline, variant, delta, expectation, tolerance,
    validation: flag('Controlled comparison', observed, 'The measured difference did not support the stated prediction.') };
  return { observations, comparison, status: comparison.validation.status };
}

export function generateExperiment(input: unknown, preview = false) {
  const { design, config } = designConfig(input, preview);
  const batch = runLab(config);
  const report = assessDesign(design, batch);
  return { design, batch, report };
}
