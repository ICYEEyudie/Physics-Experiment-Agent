import type { Binding, Sample, Vec3 } from '../../../contracts/types.ts';
import { integrate, timeGrid } from '../../../physics-core/numerics.ts';
import { fixed, type Model } from '../../model.ts';
import { verify } from './reference.ts';

function measuredPeriod(samples: Sample[]): number | null {
  const crossings: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const left = samples[i - 1];
    const right = samples[i];
    const a = left.values.angle;
    const b = right.values.angle;
    if ((a <= 0 && b > 0) || (a >= 0 && b < 0)) {
      crossings.push(left.t + (-a / (b - a)) * (right.t - left.t));
      if (crossings.length === 3) return crossings[2] - crossings[0];
    }
  }
  return null;
}

export const model: Model = {
  id: 'small_angle_pendulum',
  version: '1.0.0',
  title: 'Simple pendulum',
  physics: ['small-angle approximation', 'simple harmonic motion', 'period scaling'],
  equations: ["θ'' = −(g/L)θ", 'E = ½mL²θ̇² + ½mgLθ²', 'r⃗ = (L sin θ, −L cos θ, 0) relative to the pivot'],
  fields: [
    { key: 'length', label: 'Length', unit: 'm', min: 0.18, max: 5, default: 1 },
    { key: 'mass', label: 'Bob mass', unit: 'kg', min: 0.01, max: 20, default: 1 },
    { key: 'gravity', label: 'Gravity', unit: 'm/s²', min: 0.5, max: 40, default: 9.81 },
    { key: 'angle', label: 'Initial angle', unit: 'rad', min: -0.2, max: 0.2, default: 0.17, initial: true },
    { key: 'angularVelocity', label: 'Initial angular speed', unit: 'rad/s', min: -2, max: 2, default: 0, initial: true },
  ],
  defaults: { duration: 10, step: 0.01 },
  assumptions: ['Massless rigid length and point bob', 'No damping', 'Use sin θ ≈ θ in the equation of motion'],
  boundary: ['Pivot fixed and motion confined to a vertical plane'],
  limits: ['Predicted oscillation amplitude at most 0.20 rad', 'Mechanical energy uses quadratic small-angle potential',
    'Period is measured after three consecutive zero crossings', 'Large-angle and damped motion require other models'],
  goals: ['Measure how pendulum length changes the oscillation period'],
  channels: [
    { key: 'angle', label: 'Angle', unit: 'rad', group: 'Position' },
    { key: 'angularVelocity', label: 'Angular velocity', unit: 'rad/s', group: 'Velocity' },
    { key: 'angularAcceleration', label: 'Angular acceleration', unit: 'rad/s²', group: 'Acceleration' },
    { key: 'energy', label: 'Mechanical energy', unit: 'J', group: 'Energy' },
    { key: 'bobX', label: 'Bob x', unit: 'm', group: 'Bob position' },
    { key: 'bobY', label: 'Bob y relative to pivot', unit: 'm', group: 'Bob position' },
  ],
  measurements: [{ key: 'period', label: 'Measured period', unit: 's' }],
  inputConstraint(spec) {
    const { angle, angularVelocity } = spec.initial;
    if (Math.hypot(angle, angularVelocity * Math.sqrt(spec.parameters.length / spec.parameters.gravity)) > 0.2 + 1e-12) {
      throw new Error('Oscillation amplitude must stay within 0.20 rad for this small-angle model.');
    }
  },
  solve(spec) {
    const { length, gravity, mass } = spec.parameters;
    const { angle, angularVelocity } = spec.initial;
    const frequency = Math.sqrt(gravity / length);
    const step = Math.min(spec.solver.step, 0.025 / frequency);
    const acceleration = (theta: number) => -(frequency ** 2) * theta;
    const samples = integrate(timeGrid(spec.solver.duration, step), [angle, angularVelocity],
      step, ([theta, rate]) => [rate, acceleration(theta)], (t, [theta, rate]) => ({
        t, values: { angle: theta, angularVelocity: rate, angularAcceleration: acceleration(theta),
          energy: 0.5 * mass * length * (length * rate ** 2 + gravity * theta ** 2),
          bobX: length * Math.sin(theta), bobY: -length * Math.cos(theta) },
      }));
    return { samples, summary: { period: measuredPeriod(samples) }, events: [], ended: 'duration' };
  },
  verify,
  scene(spec, trace, other) {
    const length = spec.parameters.length;
    const otherState = other?.samples[0]?.values;
    const longest = Math.max(length, otherState ? Math.hypot(otherState.bobX, otherState.bobY) : length);
    const pivot: Vec3 = [0, 1.19 * longest, 0];
    const anchor = fixed(pivot);
    const bob: Binding = { at: pivot, terms: {}, rotation: { key: 'angle',
      radial: [0, -length, 0], tangent: [length, 0, 0] } };
    const radius = 0.052 * longest;
    const color = otherState && length < Math.hypot(otherState.bobX, otherState.bobY) - 1e-12 ? '#ca6b48' : '#238779';
    return { axes: 'right-handed-y-up', metersToWorld: 1, reference: { kind: 'plane', width: 1.6 * longest },
      camera: { target: [0, 0.69 * longest, 0], position: [0.35 * longest, 1.29 * longest, 3 * longest], span: 1.68 * longest },
      objects: [
        { id: 'support', label: '', position: fixed([0, pivot[1] + radius, 0]), color: '#607c71',
          geometry: { type: 'box', size: [0.52 * longest, radius * 1.4, 0.12 * longest] } },
        { id: 'pivot', label: '', position: anchor, color: '#517067',
          geometry: { type: 'sphere', size: [radius * 0.45, radius * 0.45, radius * 0.45] } },
        { id: 'string', label: '', position: anchor, color: '#4c6c64',
          geometry: { type: 'rod', radius: 0.009 * longest, from: anchor, to: bob } },
        { id: 'bob', label: 'Bob', position: bob, color, geometry: { type: 'sphere', size: [radius, radius, radius] } },
      ], visible: ['angle', 'angularVelocity', 'energy'],
    };
  },
};
