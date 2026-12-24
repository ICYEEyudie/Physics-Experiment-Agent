import type { ExperimentSpec, Sample, SceneObject, SceneSpec } from '../../contracts/types.ts';
import { bind, fixed, type Field, type Model } from '../../model-registry/model.ts';
import { integrate, timeGrid } from '../numerics.ts';
import { verifyOscillator } from './oscillator-reference.ts';

function modes(spec: ExperimentSpec): [number, number] {
  const { m1, m2, k1, k2, kc } = spec.parameters;
  const a = (k1 + kc) / m1;
  const d = (k2 + kc) / m2;
  const gap = Math.hypot(a - d, 2 * kc / Math.sqrt(m1 * m2));
  const upper = (a + d + gap) / 2;
  const determinant = (k1 * k2 + kc * (k1 + k2)) / (m1 * m2);
  return [Math.sqrt(determinant / upper), Math.sqrt(upper)];
}

export function measuredTransfer(samples: Sample[], carrierPeriod: number): number | null {
  if (samples.length < 3 || samples.at(-1)!.t <= carrierPeriod) return null;
  // Integrate the receiving car's energy over one carrier cycle, then find the
  // first interior peak. A 1% rise excludes numerical and low-amplitude ripples.
  const integrated = [0];
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    integrated.push(integrated[i - 1] + (current.t - previous.t) *
      (current.values.energy2 + previous.values.energy2) / 2);
  }
  let bracket = 1;
  let previous = 0;
  let slope = 0;
  let minimum = Infinity;
  const significant = 0.01 * samples[0].values.energy;
  for (let i = 1; i < samples.length; i++) {
    const start = samples[i].t - carrierPeriod;
    if (start < 0) continue;
    while (bracket < i && samples[bracket].t < start) bracket++;
    const left = samples[bracket - 1];
    const right = samples[bracket];
    const partial = (start - left.t) / (right.t - left.t);
    const area = integrated[bracket - 1] + (start - left.t) *
      (left.values.energy2 + partial * (right.values.energy2 - left.values.energy2) / 2);
    const average = (integrated[i] - area) / carrierPeriod;
    if (slope > 0 && average < previous && previous - minimum > significant) {
      return samples[i - 1].t - carrierPeriod / 2;
    }
    slope = average - previous;
    previous = average;
    minimum = Math.min(minimum, average);
  }
  return null;
}

const fields: Field[] = [
  { key: 'm1', label: 'Car 1 mass', unit: 'kg', min: 0.2, max: 10, default: 1 },
  { key: 'm2', label: 'Car 2 mass', unit: 'kg', min: 0.2, max: 10, default: 1 },
  { key: 'k1', label: 'Left spring', unit: 'N/m', min: 1, max: 90, default: 12 },
  { key: 'k2', label: 'Right spring', unit: 'N/m', min: 1, max: 90, default: 12 },
  { key: 'kc', label: 'Coupling stiffness', unit: 'N/m', min: 0, max: 90, default: 3 },
  ...(['x1', 'x2', 'v1', 'v2'] as const).map((key): Field => ({
    key, label: `Car ${key[1]} initial ${key[0] === 'x' ? 'displacement' : 'velocity'}`,
    unit: key[0] === 'x' ? 'm' : 'm/s', min: key[0] === 'x' ? -1 : -3, max: key[0] === 'x' ? 1 : 3,
    default: key === 'x1' ? 0.42 : 0, initial: true,
  })),
];

export const oscillator: Model = {
  id: 'coupled_oscillator_three_spring', version: '1.0.0', title: 'Coupled oscillators',
  physics: ['Hooke law', 'normal modes', 'beating', 'energy transfer'],
  equations: ["m₁x₁'' = −k₁x₁ − k꜀(x₁−x₂)", "m₂x₂'' = −k₂x₂ − k꜀(x₂−x₁)",
    'E = ½m₁v₁² + ½m₂v₂² + ½k₁x₁² + ½k₂x₂² + ½k꜀(x₁−x₂)²'],
  fields,
  boundary: ['Fixed outer ends and linear horizontal rail'],
  assumptions: ['Massless linear springs', 'No damping, friction or car collisions', 'Displacements measured from equilibrium'],
  limits: ['One degree of freedom per car', 'Transfer time is the first prominent peak of cycle-averaged car 2 energy after single-car release'],
  goals: ['Compare normal modes and observe energy exchange as coupling varies'],
  defaults: { duration: 18, step: 0.02 },
  presets: {
    single: { label: 'Single-car release', values: () => ({ x1: 0.42, x2: 0, v1: 0, v2: 0 }) },
    in_phase: { label: 'In phase', values: spec => modePreset(spec, false) },
    anti_phase: { label: 'Antiphase', values: spec => modePreset(spec, true) },
  },
  channels: [
    ...(['x1', 'x2', 'v1', 'v2', 'a1', 'a2'] as const).map(key => ({
      key, label: `Car ${key[1]}`, unit: { x: 'm', v: 'm/s', a: 'm/s²' }[key[0]]!,
      group: { x: 'Position', v: 'Velocity', a: 'Acceleration' }[key[0]]!,
    })),
    { key: 'energy', label: 'Total', unit: 'J', group: 'Energy' },
    { key: 'energy1', label: 'Car 1', unit: 'J', group: 'Energy' },
    { key: 'energy2', label: 'Car 2', unit: 'J', group: 'Energy' },
  ],
  measurements: [
    { key: 'frequencyLow', label: 'Lower mode', unit: 'Hz' },
    { key: 'frequencyHigh', label: 'Upper mode', unit: 'Hz' },
    { key: 'beatPeriod', label: 'Modal beat period', unit: 's' },
    { key: 'energyTransferTime', label: 'Measured transfer peak', unit: 's' },
  ],
  solve(spec) {
    const { m1, m2, k1, k2, kc } = spec.parameters;
    const { x1, x2, v1, v2 } = spec.initial;
    const { duration, step } = spec.solver;
    const [low, high] = modes(spec);
    const derive = ([x1, x2, v1, v2]: number[]) => [
      v1, v2, (-k1 * x1 - kc * (x1 - x2)) / m1, (-k2 * x2 + kc * (x1 - x2)) / m2,
    ];
    const samples = integrate(timeGrid(duration, step), [x1, x2, v1, v2], 0.035 / high, derive, (t, state) => {
      const [x1, x2, v1, v2] = state;
      const [, , a1, a2] = derive(state);
      const shared = kc * (x1 - x2) ** 2 / 4;
      const energy1 = (m1 * v1 ** 2 + k1 * x1 ** 2) / 2 + shared;
      const energy2 = (m2 * v2 ** 2 + k2 * x2 ** 2) / 2 + shared;
      return { t, values: { x1, x2, v1, v2, a1, a2, energy1, energy2, energy: energy1 + energy2 } };
    });
    return { samples, ended: 'duration', events: [], summary: {
      frequencyLow: low / (2 * Math.PI), frequencyHigh: high / (2 * Math.PI),
      beatPeriod: high - low > 1e-12 ? 2 * Math.PI / (high - low) : null,
      energyTransferTime: kc > 0 && x1 !== 0 && x2 === 0 && v1 === 0 && v2 === 0 ?
        measuredTransfer(samples, 4 * Math.PI / (high + low)) : null,
    } };
  },
  verify: verifyOscillator,
  scene(spec, trace): SceneSpec {
    let extent = 0.42;
    for (const { values } of trace.samples) extent = Math.max(extent, Math.abs(values.x1), Math.abs(values.x2));
    const carGap = extent + 0.72;
    const wall = carGap + extent + 1.05;
    const cartWidth = 0.68;
    const box = (id: string, x: number, y: number, color: string, size: [number, number, number], key?: string): SceneObject => ({
      id, label: key ? `${spec.parameters[key === 'x1' ? 'm1' : 'm2']} kg` : '', color,
      position: key ? bind([x, y, 0], key, [1, 0, 0]) : fixed([x, y, 0]),
      geometry: { type: 'box', size },
    });
    const spring = (id: string, from: SceneObject['position'], to: SceneObject['position'], color: string): SceneObject => ({
      id, label: '', color, position: fixed([0, 0, 0]), geometry: { type: 'spring', radius: 0.115, from, to },
    });
    const carAnchor = (sign: number, side: number) =>
      bind([sign * carGap + side * cartWidth / 2, 0.28, 0], sign < 0 ? 'x1' : 'x2', [1, 0, 0]);
    return { axes: 'right-handed-y-up', metersToWorld: 1, reference: { kind: 'track', width: 2 * wall + 1 },
      camera: { target: [0, 0.25, 0], position: [0.12 * wall, 1.35 * wall, 2.4 * wall], span: 2 * wall + 1.5 },
      objects: [
        box('wall_left', -wall, 0.27, '#859b98', [0.18, 0.54, 0.75]),
        box('wall_right', wall, 0.27, '#859b98', [0.18, 0.54, 0.75]),
        box('car1', -carGap, 0.26, '#238779', [cartWidth, 0.30, 0.53], 'x1'),
        box('car2', carGap, 0.26, '#cf6b49', [cartWidth, 0.30, 0.53], 'x2'),
        spring('spring_left', fixed([-wall + 0.09, 0.28, 0]), carAnchor(-1, -1), '#637977'),
        spring('spring_coupling', carAnchor(-1, 1), carAnchor(1, -1), '#268879'),
        spring('spring_right', carAnchor(1, 1), fixed([wall - 0.09, 0.28, 0]), '#637977'),
      ], visible: ['x1', 'x2', 'energy'],
    };
  },
};

function modePreset(spec: ExperimentSpec, high: boolean) {
  const { k1, k2, kc, m1, m2 } = spec.parameters;
  if (kc === 0) throw new Error('Normal-mode presets require a nonzero coupling spring.');
  const [lowFrequency, highFrequency] = modes(spec);
  const lambda = (high ? highFrequency : lowFrequency) ** 2;
  const ratio = (k1 + kc - m1 * lambda) / kc;
  // For the small component, the other row avoids subtraction close to zero.
  const inverse = (k2 + kc - m2 * lambda) / kc;
  return Math.abs(ratio) >= 1 ? { x1: 0.42 * inverse, x2: 0.42, v1: 0, v2: 0 } :
    { x1: 0.42, x2: 0.42 * ratio, v1: 0, v2: 0 };
}
