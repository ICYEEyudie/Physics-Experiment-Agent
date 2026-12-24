import type { ExperimentSpec, Vec3 } from '../../../contracts/types.ts';
import { rk4, timeGrid } from '../../../physics-core/numerics.ts';
import { fixed, type Model } from '../../model.ts';
import { beam, channel, field, gray, metric, red } from '../spatial.ts';
import { verify } from './reference.ts';

const length = 2.4;
const gravity = 9.81;
const halfWidth = .8;

export const model: Model = {
  id: 'spatial_incline', version: '1.0.0', title: '3D incline friction',
  physics: ['static and kinetic friction', 'oblique slide across a finite-width ramp', 'first edge contact'],
  equations: ['ṙ=(u,w) in downhill and lateral coordinates', 'a=(g sinθ,0) − μk g cosθ (u,w)/|(u,w)| during sliding',
    'Released from rest, stays put when tanθ ≤ μs. μk=0.75 μs.'],
  fields: [
    { ...field('angle', 'Ramp angle', 'rad', 0, Math.PI / 3, 35 * Math.PI / 180), displayUnit: '°' },
    field('roughness', 'Static friction coefficient', '1', 0, 1, .40),
    field('downSpeed', 'Initial downhill speed', 'm/s', 0, 4, .65, true),
    field('crossSpeed', 'Initial cross-ramp speed (+z)', 'm/s', -4, 4, 1.05, true),
  ],
  assumptions: ['1 kg block modelled by its sliding center, g=9.81 m/s². Starts at the midpoint of the top edge.',
    'Ramp length 2.4 m, width 1.6 m. Kinetic friction opposes the full in-plane velocity. μk=0.75 μs.',
    'downSpeed/crossSpeed refer to downhill and transverse (+z) components on the ramp.'],
  boundary: ['Stop as soon as the center reaches the bottom or either side. No post-edge flight is modelled.'],
  limits: [
    'For an oblique launch require downSpeed ≥ 0.05 m/s and g(sinθ − 0.75 μs cosθ) ≥ 0.05 m/s².',
    'Zero downSpeed and zero crossSpeed always permit release from rest.',
    'sideExit is 1 for a transverse edge, 0 for the bottom, null if no exit occurs.',
  ],
  goals: ['Predict whether a diagonal launch exits sideways, and how friction changes the exit.'],
  defaults: { duration: 4, step: .01 },
  inputConstraint({ initial: { downSpeed, crossSpeed }, parameters: { angle, roughness } }) {
    if (downSpeed === 0 && crossSpeed === 0) return;
    if (downSpeed < .05 || gravity * (Math.sin(angle) - .75 * roughness * Math.cos(angle)) < .05) {
      throw new Error('A moving launch needs downhill speed ≥ 0.05 m/s and downhill acceleration margin ≥ 0.05 m/s².');
    }
  },
  channels: [channel('down', 'Downhill distance', 'm', 'Position'), channel('cross', 'Cross-ramp position', 'm', 'Position'),
    channel('u', 'Downhill speed', 'm/s', 'Velocity'), channel('w', 'Transverse velocity', 'm/s', 'Velocity'),
    channel('speed', 'Total speed', 'm/s', 'Velocity')],
  measurements: [metric('criticalAngle', 'Static critical angle', 'rad'), metric('exitTime', 'Time to edge', 's'),
    metric('sideExit', 'Side exit indicator', '1'), metric('exitSpeed', 'Speed at edge', 'm/s'),
    metric('exitCross', 'Transverse coordinate at exit', 'm'), metric('finalCross', 'Final transverse coordinate', 'm')],
  solve(spec) {
    const { angle, roughness } = spec.parameters;
    const { downSpeed, crossSpeed } = spec.initial;
    const movingLaunch = downSpeed !== 0 || crossSpeed !== 0;
    const a = gravity * Math.sin(angle);
    const friction = .75 * roughness * gravity * Math.cos(angle);
    const staticContact = !movingLaunch && Math.tan(angle) <= roughness + 1e-14;
    const derivative = ([, , u, w]: number[]) => {
      const speed = Math.hypot(u, w);
      return speed > 0 ? [u, w, a - friction * u / speed, -friction * w / speed] : [0, 0, a - friction, 0];
    };
    const edge = (state: number[]) => state[0] >= length || Math.abs(state[1]) >= halfWidth;
    let state = [0, 0, downSpeed, crossSpeed];
    let t = 0;
    let exited = false;
    const samples = [];
    for (const target of timeGrid(spec.solver.duration, spec.solver.step)) {
      while (t < target && !exited && !staticContact) {
        const dt = Math.min(target - t, .0025);
        const next = rk4(state, dt, derivative);
        if (edge(next)) {
          let lo = 0, hi = dt;
          for (let i = 0; i < 38; i++) {
            const mid = (lo + hi) / 2;
            if (edge(rk4(state, mid, derivative))) hi = mid;
            else lo = mid;
          }
          state = rk4(state, hi, derivative);
          t += hi;
          exited = true;
        } else {
          state = next;
          t = dt === target - t ? target : t + dt;
        }
      }
      const [down, cross, u, w] = state;
      samples.push({ t: exited ? t : target, values: { down, cross, u, w, speed: Math.hypot(u, w) } });
      if (exited) break;
    }
    const last = samples.at(-1)!;
    const sideExit = !exited ? null : last.values.down >= length ? 0 : 1;
    return { samples, events: exited ? [{ kind: sideExit ? 'side-edge' : 'bottom-edge', t, values: { ...last.values } }] : [],
      ended: exited ? 'contact' : 'duration', summary: { criticalAngle: Math.atan(roughness), exitTime: exited ? t : null,
        sideExit, exitSpeed: exited ? last.values.speed : null, exitCross: exited ? last.values.cross : null, finalCross: last.values.cross } };
  },
  verify,
  scene({ parameters: { angle } }: ExperimentSpec) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const top: Vec3 = [-length * c / 2, .36 + length * s, 0];
    const center: Vec3 = [0, .36 + length * s / 2, 0];
    const blockHeight = .14, boardHeight = .10;
    return { axes: 'right-handed-y-up', metersToWorld: 1, camera: { target: [0, .65, 0], position: [3, 3.3, 4.1], span: 4.3 },
      reference: { kind: 'plane', width: 4.8 }, visible: ['down', 'cross', 'speed'],
      objects: [
        { id: 'board', label: '', color: gray, position: fixed(center),
          geometry: { type: 'orientedBox', size: [length, boardHeight, halfWidth * 2], rotationZ: -angle } },
        beam('highSupport', gray, [.13, top[1] - .13, .96], [top[0] + .15, (top[1] - .13) / 2, 0]),
        beam('foot', gray, [.14, .36, .96], [length * c / 2 - .12, .18, 0]),
        { id: 'block', label: 'Block', color: red,
          position: { at: [top[0] + (boardHeight + blockHeight) * s / 2, top[1] + (boardHeight + blockHeight) * c / 2, 0],
            terms: { down: [c, -s, 0], cross: [0, 0, 1] } },
          geometry: { type: 'orientedBox', size: [.19, blockHeight, .19], rotationZ: -angle } },
      ] };
  },
};
