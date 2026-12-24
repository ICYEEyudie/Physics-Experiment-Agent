import type { ExperimentSpec, SceneSpec, SimulationTrace } from '../../../contracts/types.ts';
import type { Model } from '../../model.ts';
import { restitutionFall } from '../../../physics-core/models/fall.ts';
import { channel, field, metric, red, sphere, xyz } from '../spatial.ts';
import { verify } from './reference.ts';

export const model: Model = {
  ...restitutionFall, id: 'spatial_projectile', title: '3D fall and rebound',
  physics: ['3D projectile motion', 'normal coefficient of restitution', 'constant lateral drive', 'smooth floor'],
  equations: ['x = vx0 t + ax t²/2, z = vz0 t', 'ẍ = ax, z̈ = 0, ÿ = −g during flight', 'vy⁺ = −e vy⁻, vx⁺ = vx⁻, vz⁺ = vz⁻'],
  fields: [
    ...restitutionFall.fields.map(f => ({ ...f, default: ({ height: 3, velocity: 1, restitution: .6 } as Record<string, number>)[f.key] ?? f.default })),
    field('vx', 'Initial x velocity', 'm/s', -12, 12, 2.5, true),
    field('ax', 'Constant acceleration along x', 'm/s²', -8, 8, 1.1),
    field('vz', 'Initial z velocity', 'm/s', -12, 12, -1.5, true),
  ],
  assumptions: ['x and z are horizontal, y is vertical. Height is clearance below the ball. Initial x=z=0.',
    'Uniform gravity and a constant external drive along x, no drag or spin. Set ax=0 for ballistic flight and restitution=0 for no rebound.',
    'Floor contact preserves horizontal velocity. The normal velocity is zero after the rest cutoff.'],
  boundary: ['Rigid floor at y=0. After a non-rebounding impact the ball slides horizontally for the remaining duration.'],
  limits: ['No air drag, spin, horizontal friction or obstacles.',
    'A rebound apex is reported only when observed in the run. First-impact x and z are null if contact is not reached.'],
  goals: ['Compare vertical bounce, horizontal range and the direction of the impact point.'],
  channels: [...restitutionFall.channels, channel('x', 'Horizontal x', 'm', 'Position'),
    channel('z', 'Horizontal z', 'm', 'Position'), channel('vx', 'x velocity', 'm/s', 'Velocity'),
    channel('vz', 'z velocity', 'm/s', 'Velocity'), channel('horizontalRange', 'Horizontal range', 'm', 'Position'),
    channel('totalSpeed', 'Total speed', 'm/s', 'Velocity')],
  measurements: [...restitutionFall.measurements, metric('impactX', 'First contact x', 'm'),
    metric('impactZ', 'First contact z', 'm'), metric('impactRange', 'First contact horizontal range', 'm'),
    metric('finalRange', 'Final horizontal range', 'm')],
  defaults: { duration: 3, step: .01 },
  solve(spec) {
    const vertical = restitutionFall.solve(spec);
    const { vx, vz } = spec.initial;
    const { ax, mass } = spec.parameters;
    const x = (t: number) => t * (vx + ax * t / 2);
    const range = (t: number) => Math.hypot(x(t), vz * t);
    const impact = vertical.summary.impactTime;
    const end = vertical.samples.at(-1)!.t;
    return { ...vertical, samples: vertical.samples.map(({ t, values }) => ({ t, values: {
      ...values, x: x(t), z: vz * t, vx: vx + ax * t, vz, horizontalRange: range(t),
      totalSpeed: Math.hypot(values.velocity, vx + ax * t, vz), energy: values.energy + mass * ((vx + ax * t) ** 2 + vz ** 2) / 2,
    } })), summary: { ...vertical.summary, impactX: impact === null ? null : x(impact),
      impactZ: impact === null ? null : vz * impact, impactRange: impact === null ? null : range(impact),
      finalRange: range(end) } };
  },
  verify,
  scene(_spec: ExperimentSpec, trace: SimulationTrace, comparison?: SimulationTrace): SceneSpec {
    const all = [trace, ...(comparison ? [comparison] : [])].flatMap(run => run.samples);
    const x = all.map(s => s.values.x);
    const z = all.map(s => s.values.z);
    const height = Math.max(1, ...all.map(s => s.values.height));
    const center = [(Math.min(...x) + Math.max(...x)) / 2, height * .40, (Math.min(...z) + Math.max(...z)) / 2] as const;
    const extent = Math.max(height, Math.max(...x) - Math.min(...x), Math.max(...z) - Math.min(...z), 2);
    const radius = Math.max(.07, extent * .018);
    return { axes: 'right-handed-y-up', metersToWorld: 1,
      camera: { target: [...center], position: [center[0] + 1.3 * extent, center[1] + .9 * extent, center[2] + 1.6 * extent], span: 1.5 * extent },
      reference: { kind: 'plane', width: 2.6 * extent }, visible: ['height', 'x', 'z', 'energy'],
      objects: [sphere('ball', red, radius, xyz([0, radius, 0], ['x', 'height', 'z']))] };
  },
};
