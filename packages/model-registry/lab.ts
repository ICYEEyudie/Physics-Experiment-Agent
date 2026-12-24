import type { ExperimentSpec, Run } from '../contracts/types.ts';
import { getModel, makeSpec, matchViews, modelStatus, simulate, updateSpec, validateSpec } from './index.ts';

export const IDEAL = 'ideal_free_fall';
export const BOUNCE = 'free_fall_with_restitution';
export const COUPLED = 'coupled_oscillator_three_spring';
export const INCLINE = 'incline_friction';

export interface LabConfig {
  selected: string;
  comparison: string | null;
  specs: Record<string, ExperimentSpec>;
  control?: { key: string; value: number; id: string };
  preview?: boolean;
}
export interface Batch {
  id: string;
  createdAt: string;
  config: LabConfig;
  runs: Run[];
}
export const viewEnd = (batch: Batch) => Math.max(...batch.runs.map(run => run.trace.samples.at(-1)!.t));

export function initialConfig(): LabConfig {
  return { selected: IDEAL, comparison: BOUNCE, specs: { [IDEAL]: makeSpec(IDEAL), [BOUNCE]: makeSpec(BOUNCE) } };
}

export function selectLab(config: LabConfig, selected: string, comparison: string | null = null): LabConfig {
  if (modelStatus(selected) === 'candidate' || (comparison && modelStatus(comparison) === 'candidate')) {
    throw new Error('model_pending: candidate is available in explicit preview.');
  }
  return { selected, comparison,
    specs: { ...config.specs, [selected]: config.specs[selected] ?? makeSpec(selected),
      ...(comparison ? { [comparison]: config.specs[comparison] ?? makeSpec(comparison) } : {}) } };
}

export function pairedSpec(config: LabConfig): ExperimentSpec | undefined {
  const selected = config.specs[config.selected];
  if (config.control) {
    return updateSpec({ ...selected, id: config.control.id }, { [config.control.key]: config.control.value });
  }
  if (!config.comparison) return undefined;
  const primary = config.specs[config.selected];
  const other = config.specs[config.comparison];
  if (primary.model.id !== IDEAL || other.model.id !== BOUNCE) {
    throw new Error('Select the fall comparison or an individual experiment.');
  }
  return updateSpec(other, {
    ...primary.parameters, ...primary.initial, duration: primary.solver.duration, step: primary.solver.step,
  });
}

export function runLab(config: LabConfig): Batch {
  const primary = validateSpec(config.specs[config.selected]);
  const secondary = pairedSpec(config);
  const runs = matchViews([simulate(primary, config.preview), ...(secondary ? [simulate(secondary, config.preview)] : [])]);
  return { id: runs[0].trace.runId, createdAt: new Date().toISOString(), config, runs };
}

export function inputSpecs(config: LabConfig) {
  const primary = config.specs[config.selected];
  const extras = config.comparison ? getModel(config.comparison).fields
    .filter(field => !getModel(config.selected).fields.some(shared => shared.key === field.key)) : [];
  return { primary, extras, model: getModel(config.selected) };
}
