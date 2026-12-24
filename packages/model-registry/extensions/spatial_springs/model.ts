import type { Vec3 } from '../../../contracts/types.ts';
import { integrate, timeGrid } from '../../../physics-core/numerics.ts';
import { fixed, type Model } from '../../model.ts';
import { add, axisNames, beam, channel, connector, field, gray, metric, norm, red, scale, sphere, xyz } from '../spatial.ts';
import { verify } from './reference.ts';

const parameters = [
  field('m1', 'Mass 1', 'kg', .4, 5, 1), field('m2', 'Mass 2', 'kg', .4, 5, 1.5),
  field('k1', 'Left spring stiffness', 'N/m', 2, 50, 10), field('k2', 'Right spring stiffness', 'N/m', 2, 50, 14),
  field('kc', 'Coupling stiffness', 'N/m', .1, 50, 7),
];
const positions = [1, 2].flatMap(i => axisNames.map(a => a + i));
const velocities = positions.map(key => 'v' + key);
const displacement = [.30, .13, -.20, -.10, -.12, .22];
const speed = [0, .45, .36, .17, 0, 0];

export const model: Model = {
  id: 'spatial_springs', version: '1.0.0', title: '3D coupled springs',
  physics: ['three-component displacements', 'linear vector springs', 'coupled normal modes'],
  equations: ['m₁q̈₁ = −(k₁+kc)q₁ + kc q₂', 'm₂q̈₂ = kc q₁ − (k₂+kc)q₂',
    'q₁ and q₂ are 3D displacements from static equilibrium'],
  fields: [...parameters, ...positions.map((k, i) => field(k, 'Initial displacement ' + k, 'm', -.8, .8, displacement[i], true)),
    ...velocities.map((k, i) => field(k, 'Initial velocity ' + k, 'm/s', -2, 2, speed[i], true))],
  assumptions: ['Two point masses, three ideal zero-natural-length vector springs, fixed supports in microgravity.',
    'x1/y1/z1 and x2/y2/z2 are displacements from each mass’s equilibrium. Same stiffness in every direction.'],
  boundary: ['Two fixed end supports, no collisions, damping or hard stops.'],
  limits: ['Linear vector-spring idealization. Ordinary finite-rest-length springs and collisions are outside this model.',
    'Frequencies refer to normal modes, even when one mode is not excited.'],
  goals: ['Excite more than one direction and compare frequencies, component motion and energy transfer.'],
  defaults: { duration: 8, step: .02 },
  channels: [...positions.map(k => channel(k, k, 'm', 'Position')), ...velocities.map(k => channel(k, k, 'm/s', 'Velocity')),
    channel('energy', 'Total energy above equilibrium', 'J', 'Energy'),
    channel('speed2', 'Mass 2 speed', 'm/s', 'Velocity')],
  measurements: [metric('frequencyLow', 'Low-mode frequency', 'Hz'), metric('frequencyHigh', 'High-mode frequency', 'Hz'),
    metric('energyInitial', 'Initial energy above equilibrium', 'J'), metric('finalSpeed2', 'Final mass 2 speed', 'm/s')],
  solve({ parameters: { m1, m2, k1, k2, kc }, initial, solver }) {
    const a = (k1 + kc) / m1;
    const b = (k2 + kc) / m2;
    const separation = Math.hypot(a - b, 2 * kc / Math.sqrt(m1 * m2));
    const samples = integrate(timeGrid(solver.duration, solver.step), [...positions, ...velocities].map(k => initial[k]), .0015,
      state => [...state.slice(6), ...axisNames.map((_, i) => -a * state[i] + kc * state[i + 3] / m1),
        ...axisNames.map((_, i) => kc * state[i] / m2 - b * state[i + 3])],
      (t, state) => {
        const q1 = state.slice(0, 3) as Vec3;
        const q2 = state.slice(3, 6) as Vec3;
        const v1 = state.slice(6, 9) as Vec3;
        const v2 = state.slice(9, 12) as Vec3;
        const values = Object.fromEntries([...positions, ...velocities].map((k, i) => [k, state[i]]));
        return { t, values: { ...values, energy: (m1 * norm(v1) ** 2 + m2 * norm(v2) ** 2 + k1 * norm(q1) ** 2 +
          k2 * norm(q2) ** 2 + kc * norm(add(q2, scale(q1, -1))) ** 2) / 2, speed2: norm(v2) } };
      });
    return { samples, events: [], ended: 'duration', summary: {
      frequencyLow: Math.sqrt((a + b - separation) / 2) / (2 * Math.PI),
      frequencyHigh: Math.sqrt((a + b + separation) / 2) / (2 * Math.PI),
      energyInitial: samples[0].values.energy, finalSpeed2: samples.at(-1)!.values.speed2,
    } };
  },
  verify,
  scene(spec, trace, comparison) {
    const { k1, k2, kc } = spec.parameters;
    const left: Vec3 = [-2, 1.8, -.75];
    const right: Vec3 = [2, 2.3, .75];
    const chord = add(right, scale(left, -1));
    const compliance = 1 / k1 + 1 / kc + 1 / k2;
    const eq1 = add(left, scale(chord, 1 / k1 / compliance));
    const eq2 = add(right, scale(chord, 1 - 1 / k2 / compliance));
    const first = xyz(eq1, positions.slice(0, 3));
    const second = xyz(eq2, positions.slice(3, 6));
    let offset = 0;
    for (const trajectory of [trace, ...(comparison ? [comparison] : [])]) {
      for (const s of trajectory.samples) offset = Math.max(offset, ...positions.map(key => Math.abs(s.values[key])));
    }
    const span = 5.7 + 2.9 * offset;
    return {
      axes: 'right-handed-y-up', metersToWorld: 1,
      camera: { target: [0, 1.8, 0], position: [5, 5, 8], span },
      reference: { kind: 'plane', width: span * 1.5 }, visible: [...positions, 'energy'],
      objects: [
        beam('anchor1', gray, [.16, .47, .47], left), beam('anchor2', gray, [.16, .47, .47], right),
        sphere('mass1', red, .13, first), sphere('mass2', '#646464', .15, second),
        connector('spring1', 'spring', fixed(left), first, .05, gray),
        connector('coupling', 'spring', first, second, .06, red),
        connector('spring2', 'spring', second, fixed(right), .05, gray),
      ],
    };
  },
};
