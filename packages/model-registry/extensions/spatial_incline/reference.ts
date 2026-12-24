import type { ExperimentSpec, SimulationTrace } from '../../../contracts/types.ts';
import { flag, near, worst } from '../../../physics-core/checks.ts';

export function verify(spec: ExperimentSpec, trace: SimulationTrace) {
  const { angle, roughness } = spec.parameters;
  const { downSpeed, crossSpeed } = spec.initial;
  const drive = 9.81 * Math.sin(angle);
  const resistance = 9.81 * Math.cos(angle) * 3 * roughness / 4;
  const slidingFromRest = Math.sin(angle) > roughness * Math.cos(angle) + 1e-14;
  let down = 0, cross = 0, u = downSpeed, w = crossSpeed, time = 0;
  const track = trace.samples.map(({ t }) => {
    if (crossSpeed === 0) {
      const acceleration = downSpeed > 0 || slidingFromRest ? drive - resistance : 0;
      return [downSpeed * t + .5 * acceleration * t * t, 0, downSpeed + acceleration * t, 0];
    }
    // Independent explicit midpoint integration to the exact reported sample times.
    const count = Math.ceil((t - time) / .0005);
    const dt = (t - time) / count;
    for (let i = 0; i < count; i++) {
      const speed = Math.hypot(u, w);
      const midU = u + dt * (drive - resistance * u / speed) / 2;
      const midW = w - dt * resistance * w / speed / 2;
      const midSpeed = Math.hypot(midU, midW);
      down += dt * midU;
      cross += dt * midW;
      u += dt * (drive - resistance * midU / midSpeed);
      w -= dt * resistance * midW / midSpeed;
    }
    time = t;
    return [down, cross, u, w];
  });
  const last = trace.samples.at(-1)!;
  const [d, c, speedDown, speedCross] = track.at(-1)!;
  const contact = trace.ended === 'contact';
  const edgeDistance = Math.min(Math.abs(d - 2.4), Math.abs(Math.abs(c) - .8));
  const atCorner = Math.abs(d - 2.4) <= .0001 && Math.abs(Math.abs(c) - .8) <= .0001;
  const side = !contact ? null : atCorner ? trace.summary.sideExit : Math.abs(d - 2.4) < Math.abs(Math.abs(c) - .8) ? 0 : 1;
  return [
    worst('Independent ramp trajectory', trace.samples.flatMap(({ values: v }, i) =>
      [v.down, v.cross, v.u, v.w, v.speed].map((value, j) => [value, j === 4 ? Math.hypot(track[i][2], track[i][3]) : track[i][j]] as const)), .0001),
    flag('First edge termination or elapsed duration', track.slice(0, -1).every(([d, c]) => d <= 2.4001 && Math.abs(c) <= .8001) &&
      d <= 2.4001 && Math.abs(c) <= .8001 && (contact ? edgeDistance <= .0001 : last.t === spec.solver.duration), 'Run ended off the ramp or terminated early.'),
    flag('Exit event matches trajectory', contact ? trace.events.length === 1 && trace.events[0].t === last.t &&
      trace.events[0].kind === (side ? 'side-edge' : 'bottom-edge') : trace.events.length === 0, 'Unexpected edge event.'),
    near('Static threshold', trace.summary.criticalAngle, Math.atan(roughness), 1e-10),
    near('Exit time', trace.summary.exitTime, contact ? last.t : null, 1e-10),
    near('Exit category', trace.summary.sideExit, side, 0),
    near('Speed at the edge', trace.summary.exitSpeed, contact ? Math.hypot(speedDown, speedCross) : null, .0001),
    near('Cross coordinate at the edge', trace.summary.exitCross, contact ? c : null, .0001),
    near('Final cross coordinate', trace.summary.finalCross, c, .0001),
  ];
}
