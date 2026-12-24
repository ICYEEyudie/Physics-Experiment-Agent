import { protocol, assertSchema } from '../contracts/schema.ts';
import type { ExperimentSpec, Run, SceneSpec, SimulationTrace, ValidationReport } from '../contracts/types.ts';
import { flag, report } from '../physics-core/checks.ts';
import { idealFall, restitutionFall } from '../physics-core/models/fall.ts';
import { oscillator } from '../physics-core/models/oscillator.ts';
import type { Model } from './model.ts';
import { extensions } from './extensions.ts';

const models = new Map<string, Model>([idealFall, restitutionFall, oscillator, ...extensions.map(entry => entry.model)]
  .map(model => [model.id, model]));
export const modelStatus = (id: string) =>
  extensions.some(entry => entry.model.id === id && entry.acceptance === null) ? 'candidate' : 'validated';

export function getModel(id: string): Model {
  const model = models.get(id);
  if (!model) throw new Error(`Unsupported model: ${id}`);
  return model;
}
export function listModels() {
  return [...models.values()].map(({ solve, verify, scene, inputConstraint, presets, ...metadata }) => ({
    ...metadata, status: modelStatus(metadata.id),
    presets: Object.entries(presets ?? {}).map(([key, preset]) => ({ key, label: preset.label })),
  }));
}

export function makeSpec(modelId: string, question?: string): ExperimentSpec {
  const model = getModel(modelId);
  const spec: ExperimentSpec = {
    id: crypto.randomUUID(), question: question ?? model.title, model: { id: model.id, version: model.version },
    parameters: {}, units: { duration: 's', step: 's' }, initial: {}, solver: { ...model.defaults },
    boundary: [...model.boundary], assumptions: [...model.assumptions], goals: [...model.goals],
    measurements: model.measurements.map(item => item.key),
  };
  for (const field of model.fields) {
    (field.initial ? spec.initial : spec.parameters)[field.key] = field.default;
    spec.units[field.key] = field.unit;
  }
  return spec;
}

export function validateSpec(value: unknown): ExperimentSpec {
  assertSchema<ExperimentSpec>(protocol.experimentSpec, value);
  const model = getModel(value.model.id);
  if (value.model.version !== model.version) throw new Error('Unsupported model version.');
  for (const field of model.fields) {
    const entry = (field.initial ? value.initial : value.parameters)[field.key];
    if (!Number.isFinite(entry) || entry < field.min || entry > field.max) {
      throw new Error(`${field.label} must be between ${field.min} and ${field.max} ${field.unit}.`);
    }
    if (value.units[field.key] !== field.unit) throw new Error(`Expected ${field.unit} for ${field.key}.`);
  }
  if (Object.keys(value.parameters).length + Object.keys(value.initial).length !== model.fields.length ||
      Object.keys(value.units).length !== model.fields.length + 2) throw new Error('Unexpected input fields.');
  if (value.units.duration !== 's' || value.units.step !== 's') throw new Error('Solver time units must be seconds.');
  if (value.solver.step > value.solver.duration || value.solver.duration / value.solver.step > 25000) {
    throw new Error('Use a step no greater than duration and at most 25,000 regular steps.');
  }
  if (new Set(value.measurements).size !== value.measurements.length ||
    value.measurements.some(key => !model.measurements.some(metric => metric.key === key))) {
    throw new Error('Unknown or duplicate measurement.');
  }
  model.inputConstraint?.(value);
  return value;
}

export function updateSpec(spec: ExperimentSpec, values: Record<string, number>): ExperimentSpec {
  const updated = structuredClone(spec);
  const fields = getModel(spec.model.id).fields;
  for (const [key, value] of Object.entries(values)) {
    const field = fields.find(item => item.key === key);
    if (key === 'duration' || key === 'step') updated.solver[key] = value;
    else if (field) (field.initial ? updated.initial : updated.parameters)[key] = value;
    else throw new Error(`Unknown experiment field: ${key}`);
  }
  return validateSpec(updated);
}

export function verifyTrace(specValue: unknown, traceValue: unknown): ValidationReport {
  const spec = validateSpec(specValue);
  assertSchema<SimulationTrace>(protocol.simulationTrace, traceValue);
  const trace = traceValue;
  const model = getModel(spec.model.id);
  const sampleTimes = new Set(trace.samples.map(sample => sample.t));
  const checks = [
    flag('Model and experiment identity', trace.experimentId === spec.id && trace.model.id === model.id &&
      trace.model.version === model.version, 'Trace does not belong to the experiment.'),
    flag('Increasing trace times and correct channel dimensions', trace.samples[0].t === 0 &&
      trace.samples.every(({ t, values }, index) =>
        t <= spec.solver.duration + 1e-12 && (!index || (t > trace.samples[index - 1].t &&
          t - trace.samples[index - 1].t <= spec.solver.step + 1e-10)) &&
        Object.keys(values).length === model.channels.length && model.channels.every(({ key }) => Number.isFinite(values[key]))),
    'Times or per-model channel dimensions are invalid.'),
    flag('Events in order, with exact samples', trace.events.every(({ t }, index) =>
      (!index || t > trace.events[index - 1].t) && sampleTimes.has(t)),
    'An event is out of sequence or lacks a sample.'),
    flag('Expected summary channels', Object.keys(trace.summary).length === model.measurements.length &&
      model.measurements.every(({ key }) => Object.hasOwn(trace.summary, key)), 'Missing or unexpected summary channel.'),
  ];
  if (checks.every(check => check.status === 'PASS')) checks.push(...model.verify(spec, trace));
  const result = report(trace, checks);
  assertSchema<ValidationReport>(protocol.validationReport, result);
  return result;
}

export function simulate(value: unknown, preview = false): Run {
  const spec = validateSpec(value);
  if (!preview && modelStatus(spec.model.id) === 'candidate') throw new Error('model_pending: candidate requires explicit preview.');

  const { solve, scene } = getModel(spec.model.id);
  const trace = { runId: crypto.randomUUID(), experimentId: spec.id, model: spec.model, ...solve(spec) };
  const verification = verifyTrace(spec, trace);
  if (verification.status !== 'PASS') {
    throw new Error(verification.checks.filter(check => check.status !== 'PASS').map(check => check.name).join('; '));
  }
  const sceneSpec = scene(spec, trace);
  assertSchema<SceneSpec>(protocol.sceneSpec, sceneSpec);
  const channelKeys = new Set(Object.keys(trace.samples[0].values));
  const objectIds = new Set(sceneSpec.objects.map(object => object.id));
  if (objectIds.size !== sceneSpec.objects.length || sceneSpec.visible.some(key => !channelKeys.has(key)) ||
      sceneSpec.objects.some(object => {
        const bindings = [object.position];
        if ('from' in object.geometry) bindings.push(object.geometry.from, object.geometry.to);
        return bindings.some(binding => Object.keys(binding.terms).some(key => !channelKeys.has(key)) ||
          (binding.rotation && !channelKeys.has(binding.rotation.key)));
      })) throw new Error('Scene uses missing channels or duplicate object IDs.');
  return { spec, trace, scene: sceneSpec, verification };
}

export function matchViews(runs: Run[]): Run[] {
  if (runs.length !== 2 || runs.some(run => run.scene.reference.kind !== runs[0].scene.reference.kind)) return runs;
  return runs.map((run, i) => ({
    ...run, scene: getModel(run.spec.model.id).scene(run.spec, run.trace, runs[1 - i].trace),
  }));
}
