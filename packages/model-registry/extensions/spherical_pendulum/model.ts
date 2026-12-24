import type { ExperimentSpec, Vec3 } from '../../../contracts/types.ts';
import { integrate, timeGrid } from '../../../physics-core/numerics.ts';
import { fixed, type Model } from '../../model.ts';
import { add, beam, channel, connector, dot, field, gray, metric, norm, red, scale, sphere, xyz } from '../spatial.ts';
import { verify } from './reference.ts';

function start(spec: ExperimentSpec): number[] {
  const { length } = spec.parameters;
  const { tilt, azimuth, radialSpeed, tangentSpeed } = spec.initial;
  const sin = Math.sin(tilt), cos = Math.cos(tilt);
  const east = Math.cos(azimuth), north = Math.sin(azimuth);
  return [length * sin * east, -length * cos, length * sin * north,
    radialSpeed * cos * east - tangentSpeed * north, radialSpeed * sin,
    radialSpeed * cos * north + tangentSpeed * east];
}

export const model: Model = {
  id: 'spherical_pendulum', version: '1.0.0', title: '3D spherical pendulum',
  physics: ['nonlinear pendulum', 'three-dimensional constrained motion', 'vertical angular momentum'],
  equations: ['r̈ = G − [(G·r + v·v)/L²] r, where G=(0,−g,0)', '|r|=L, r·v=0', 'L_y=m(z vx − x vz)'],
  fields: [field('length', 'Rod length', 'm', .4, 4, 1.3), field('mass', 'Bob mass', 'kg', .1, 5, 1),
    field('gravity', 'Gravity', 'm/s²', 1, 20, 9.81),
    { ...field('tilt', 'Initial tilt from downward vertical', 'rad', 0, 1, .43, true), displayUnit: '°' },
    { ...field('azimuth', 'Initial azimuth from +x toward +z', 'rad', -Math.PI, Math.PI, .35, true), displayUnit: '°' },
    field('radialSpeed', 'Initial speed toward increasing tilt', 'm/s', -1.5, 1.5, .22, true),
    field('tangentSpeed', 'Initial speed toward increasing azimuth', 'm/s', -2, 2, .85, true)],
  assumptions: ['Ideal rigid massless rod, point bob, frictionless pivot. x/z horizontal, y measured upward relative to the pivot.',
    'Positive radialSpeed increases tilt. Positive tangentSpeed moves toward increasing azimuth from +x toward +z.',
    'Energy measured relative to the lowest bob position.'],
  limits: ['No damping, springy tether or driven pivot. No small-angle approximation.', 'Tilt statistics use the saved time grid.'],
  boundary: ['Rod fixes distance to the pivot.'],
  goals: ['Compare a planar swing, a precessing swing and a conical orbit by changing sideways launch velocity.'],
  defaults: { duration: 7, step: .0125 },
  channels: [channel('x', 'Bob x', 'm', 'Position'), channel('y', 'Bob y from pivot', 'm', 'Position'),
    channel('z', 'Bob z', 'm', 'Position'), channel('vx', 'x velocity', 'm/s', 'Velocity'),
    channel('vy', 'y velocity', 'm/s', 'Velocity'), channel('vz', 'z velocity', 'm/s', 'Velocity'),
    channel('tilt', 'Tilt', 'rad', 'Angle'), channel('speed', 'Bob speed', 'm/s', 'Velocity'),
    channel('energy', 'Mechanical energy', 'J', 'Energy'), channel('angularMomentumY', 'Vertical angular momentum', 'kg·m²/s', 'Momentum')],
  measurements: [metric('maxTilt', 'Maximum sampled tilt', 'rad'), metric('minTilt', 'Minimum sampled tilt', 'rad'),
    metric('energyInitial', 'Initial energy', 'J'), metric('angularMomentumY', 'Vertical angular momentum', 'kg·m²/s'),
    metric('finalSpeed', 'Final speed', 'm/s')],
  solve(spec) {
    const { parameters: { gravity: g, length, mass }, solver } = spec;
    const gravity: Vec3 = [0, -g, 0];
    const samples = integrate(timeGrid(solver.duration, solver.step), start(spec), .0015, state => {
      const r = state.slice(0, 3) as Vec3;
      const v = state.slice(3) as Vec3;
      return [...v, ...add(gravity, scale(r, -(dot(r, gravity) + dot(v, v)) / length ** 2))];
    }, (t, [x, y, z, vx, vy, vz]) => {
      const speed = norm([vx, vy, vz]);
      return { t, values: { x, y, z, vx, vy, vz, tilt: Math.atan2(Math.hypot(x, z), -y),
        energy: mass * (speed * speed / 2 + g * (length + y)), angularMomentumY: mass * (z * vx - x * vz), speed } };
    });
    return { samples, events: [], ended: 'duration', summary: {
      minTilt: Math.min(...samples.map(s => s.values.tilt)), maxTilt: Math.max(...samples.map(s => s.values.tilt)),
      energyInitial: samples[0].values.energy, angularMomentumY: samples[0].values.angularMomentumY, finalSpeed: samples.at(-1)!.values.speed,
    } };
  },
  verify,
  scene(spec) {
    const { length } = spec.parameters;
    const pivot: Vec3 = [0, 1.27 * length, 0];
    const bob = xyz(pivot);
    return { axes: 'right-handed-y-up', metersToWorld: 1, reference: { kind: 'plane', width: 3.4 * length },
      camera: { target: [0, .64 * length, 0], position: [2.5 * length, 1.7 * length, 3.5 * length], span: 2.9 * length },
      visible: ['x', 'y', 'z', 'tilt'], objects: [
        beam('pivotBeam', gray, [1.1 * length, .09 * length, .12 * length], [0, pivot[1] + .045 * length, 0]),
        beam('support', gray, [.08 * length, pivot[1], .10 * length], [-.50 * length, pivot[1] / 2, 0]),
        connector('rod', 'rod', fixed(pivot), bob, .014 * length, gray),
        sphere('bob', red, .068 * length, bob),
      ] };
  },
};
