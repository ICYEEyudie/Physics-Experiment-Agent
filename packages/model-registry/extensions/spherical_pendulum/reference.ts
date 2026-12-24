import type { ExperimentSpec, SimulationTrace, Vec3 } from '../../../contracts/types.ts';
import { near, worst } from '../../../physics-core/checks.ts';
import { add, dot, norm, scale } from '../spatial.ts';

export function verify(spec: ExperimentSpec, trace: SimulationTrace) {
  const { mass, length, gravity } = spec.parameters;
  const { tilt, azimuth, radialSpeed, tangentSpeed } = spec.initial;
  const n: Vec3 = [Math.cos(azimuth), 0, Math.sin(azimuth)];
  const up: Vec3 = [0, 1, 0];
  let r = add(scale(n, length * Math.sin(tilt)), scale(up, -length * Math.cos(tilt)));
  let v = add(add(scale(n, radialSpeed * Math.cos(tilt)), scale(up, radialSpeed * Math.sin(tilt))),
    scale([-n[2], 0, n[0]], tangentSpeed));
  const energy = mass * ((radialSpeed ** 2 + tangentSpeed ** 2) / 2 + gravity * length * (1 - Math.cos(tilt)));
  const momentum = -mass * length * Math.sin(tilt) * tangentSpeed;
  let time = 0;
  // Constrained velocity Verlet. Solve the position constraint after the gravity kick,
  // then project the velocity onto the new tangent plane.
  const track = trace.samples.map(({ t }) => {
    const count = Math.ceil((t - time) / .0002);
    const step = (t - time) / count;
    for (let k = 0; k < count; k++) {
      const drift = add(add(r, scale(v, step)), scale(up, -gravity * step ** 2 / 2));
      const parallel = dot(r, drift) / length ** 2;
      const correction = Math.sqrt(parallel ** 2 + 1 - dot(drift, drift) / length ** 2) - parallel;
      const next = add(drift, scale(r, correction));
      const kick = add(scale(add(next, scale(r, -1)), 1 / step), scale(up, -gravity * step / 2));
      v = add(kick, scale(next, -dot(next, kick) / length ** 2));
      r = next;
    }
    time = t;
    return { r, v, tilt: Math.atan2(Math.hypot(r[0], r[2]), -r[1]) };
  });
  return [
    worst('Constrained Verlet position', trace.samples.map(({ values: s }, i) => [
      Math.hypot(s.x - track[i].r[0], s.y - track[i].r[1], s.z - track[i].r[2]), 0]), .001),
    worst('Constrained Verlet velocity', trace.samples.map(({ values: s }, i) => [
      Math.hypot(s.vx - track[i].v[0], s.vy - track[i].v[1], s.vz - track[i].v[2]), 0]), .004),
    worst('Rod constraint', trace.samples.map(({ values: v }) => [Math.hypot(v.x, v.y, v.z), length]), 1e-5),
    worst('Vertical angular momentum', trace.samples.flatMap(({ values: v }) => [
      [mass * (v.z * v.vx - v.x * v.vz), momentum], [v.angularMomentumY, momentum]] as const), 1e-4),
    worst('Constant mechanical energy', trace.samples.flatMap(({ values: v }) => [
      [mass * ((v.vx ** 2 + v.vy ** 2 + v.vz ** 2) / 2 + gravity * (length + v.y)), energy], [v.energy, energy]] as const), .001),
    worst('Tilt and speed channels', trace.samples.flatMap(({ values: s }, i) =>
      [[s.tilt, track[i].tilt], [s.speed, norm(track[i].v)]] as const), .004),
    near('Maximum sampled tilt', trace.summary.maxTilt, Math.max(...track.map(s => s.tilt)), .004),
    near('Minimum sampled tilt', trace.summary.minTilt, Math.min(...track.map(s => s.tilt)), .004),
    near('Initial energy', trace.summary.energyInitial, energy, 1e-10),
    near('Momentum summary', trace.summary.angularMomentumY, momentum, 1e-10),
    near('Final speed', trace.summary.finalSpeed, norm(track.at(-1)!.v), .004),
  ];
}
