import type { Binding, ExperimentSpec, Metrics, Sample, PhysicsEvent, SceneSpec, SimulationTrace, ValidationCheck, Vec3 } from '../contracts/types.ts';

export interface Field {
  key: string; label: string; unit: string; min: number; max: number; default: number; initial?: true;
  displayUnit?: '°';
}
export interface Channel { key: string; label: string; unit: string; group: string; displayUnit?: '°' }
export interface Model {
  id: string;
  version: string;
  title: string;
  physics: string[];
  equations: string[];
  fields: Field[];
  assumptions: string[];
  boundary: string[];
  limits: string[];
  goals: string[];
  channels: Channel[];
  measurements: Omit<Channel, 'group'>[];
  defaults: ExperimentSpec['solver'];
  presets?: Record<string, { label: string; values: (spec: ExperimentSpec) => Record<string, number> }>;
  inputConstraint?: (spec: ExperimentSpec) => void;
  solve: (spec: ExperimentSpec) => {
    samples: Sample[]; events: PhysicsEvent[]; summary: Metrics; ended: SimulationTrace['ended'];
  };
  verify: (spec: ExperimentSpec, trace: SimulationTrace) => ValidationCheck[];
  scene: (spec: ExperimentSpec, trace: SimulationTrace, compare?: SimulationTrace) => SceneSpec;
}

export const fixed = (at: Vec3): Binding => ({ at, terms: {} });
export const bind = (at: Vec3, key: string, direction: Vec3): Binding => ({ at, terms: { [key]: direction } });

export function worldPosition(binding: Binding, values: Record<string, number>, scale = 1): Vec3 {
  const result: Vec3 = [...binding.at];
  for (const [key, direction] of Object.entries(binding.terms)) {
    for (let axis = 0; axis < 3; axis++) result[axis] += values[key] * direction[axis];
  }
  if (binding.rotation) {
    const { key, radial, tangent } = binding.rotation;
    const angle = values[key];
    for (let axis = 0; axis < 3; axis++) result[axis] += radial[axis] * Math.cos(angle) + tangent[axis] * Math.sin(angle);
  }
  return [result[0] * scale, result[1] * scale, result[2] * scale];
}
