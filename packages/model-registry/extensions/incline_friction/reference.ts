import { flag, near, worst } from '../../../physics-core/checks.ts';
import type { Model } from '../../model.ts';

export const verify: Model['verify'] = (spec, trace) => {
  const { angle, roughness } = spec.parameters;
  const slope = Math.tan(angle);
  const normal = 9.81 / Math.hypot(1, slope);
  const drive = normal * slope;
  const limit = normal * roughness;
  const critical = Math.atan(roughness);
  // The tangent can round to either side of the threshold at machine precision.
  const sliding = Math.abs(slope - roughness) <= 4 * Number.EPSILON
    ? angle > critical : slope > roughness;
  const friction = sliding ? normal * (roughness * 3 / 4) : drive;
  const a = sliding ? normal * (slope - roughness * 3 / 4) : 0;
  const travel = 2.4;
  const exitSpeed = Math.sqrt(2 * a * travel);
  const exitTime = a > 0 ? exitSpeed / a : Infinity;
  const horizon = spec.solver.duration;
  // At the time limit, both equivalent arrival calculations can round differently.
  const timeTolerance = 2e-12;
  const reached = Math.abs(exitTime - horizon) <= timeTolerance
    ? trace.ended === 'contact' : exitTime <= horizon;
  const end = reached ? exitTime : horizon;
  const last = trace.samples.at(-1)!;
  const [release, arrival] = trace.events;
  const expectedEventCount = Number(sliding) + Number(reached);
  const stateTolerance = 2e-10;
  return [
    worst('Analytic downhill distance', trace.samples.map(({ t, values }) => [values.distance, 0.5 * a * t ** 2]), stateTolerance),
    worst('Analytic speed', trace.samples.map(({ t, values }) => [values.speed, a * t]), stateTolerance),
    worst('Projected downhill gravity', trace.samples.map(({ values }) => [values.driveForce, drive]), 2e-13),
    worst('Static friction capacity', trace.samples.map(({ values }) => [values.staticLimit, limit]), 2e-13),
    worst('Static balance or kinetic friction', trace.samples.map(({ values }) => [values.frictionForce, friction]), 2e-13),
    worst('Net acceleration', trace.samples.map(({ values }) => [values.acceleration, a]), 2e-13),
    worst('Work–energy balance per unit mass', trace.samples.map(({ values }) =>
      [0.5 * values.speed ** 2, (drive - friction) * values.distance]), stateTolerance),
    flag('Rest initial state and bounded nondecreasing downhill motion', trace.samples[0].values.distance === 0 &&
      trace.samples[0].values.speed === 0 && trace.samples.every(({ values }, i) =>
        values.distance >= 0 && values.distance <= travel + stateTolerance && values.speed >= 0 &&
        (!i || (values.distance >= trace.samples[i - 1].values.distance && values.speed >= trace.samples[i - 1].values.speed))),
    'Initial conditions or along-ramp bounds violated.'),
    near('Critical release angle', trace.summary.criticalAngle, critical, 2e-15),
    near('Observed onset from rest', trace.summary.slipTime, sliding ? 0 : null, 0),
    near('Observed end of ramp', trace.summary.endTime, reached ? exitTime : null, timeTolerance),
    near('Peak speed by constant-acceleration motion', trace.summary.peakSpeed, a * end, stateTolerance),
    near('Observation stops at requested horizon or ramp end', last.t, end, timeTolerance),
    flag('Onset and terminal event semantics', trace.ended === (reached ? 'contact' : 'duration') &&
      trace.events.length === expectedEventCount &&
      (!sliding || (release?.kind === 'slip' && release.t === 0 && Object.keys(release.values).length === 1 &&
        Math.abs(release.values.acceleration - a) <= 2e-13)) &&
      (!reached || (arrival?.kind === 'ramp_end' && arrival.t === last.t && Object.keys(arrival.values).length === 2 &&
        arrival.values.distance === travel && Math.abs(arrival.values.speed - exitSpeed) <= stateTolerance)),
    'Missing, unexpected or inconsistent physical event.'),
  ];
};
