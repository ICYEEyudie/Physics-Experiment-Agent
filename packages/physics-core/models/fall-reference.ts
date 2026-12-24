import type { ExperimentSpec, SimulationTrace } from '../../contracts/types.ts';
import { flag, near, worst } from '../checks.ts';

// Uses the initial energy and a geometric sequence of complete bounce flights.
export function verifyFall(spec: ExperimentSpec, trace: SimulationTrace, bounce: boolean) {
  const { gravity: g, mass: m, restitution: e, sleepSpeed } = spec.parameters;
  const { height: h, velocity: v } = spec.initial;
  const duration = spec.solver.duration;
  const initialImpactSpeed = Math.sqrt(v * v + 2 * g * h);
  const t0 = (v + initialImpactSpeed) / g;
  const energy = m * (g * h + v * v / 2);
  const timeTolerance = 3e-10;
  const velocityTolerance = 1e-8;
  const energyTolerance = 2e-9 * Math.max(1, energy);
  const expected: { t: number; incoming: number; natural: number; outgoing: number }[] = [];
  if (t0 <= duration) {
    for (let n = 0; n <= 12000; n++) {
      const power = bounce ? e ** n : 1;
      const series = !bounce || n === 0 ? 0 :
        e === 1 ? n : e === 0 ? 0 : -e * Math.expm1(n * Math.log(e)) / (1 - e);
      const t = t0 + (2 * initialImpactSpeed / g) * series;
      if (t > duration + timeTolerance) break;
      const incoming = -initialImpactSpeed * power;
      const natural = bounce ? -e * incoming : 0;
      const outgoing = bounce && e !== 1 && natural < sleepSpeed ? 0 : natural;
      expected.push({ t, incoming, natural, outgoing });
      if (!bounce || outgoing === 0) break;
    }
  }

  const count = Math.min(trace.events.length, expected.length);
  const eventPairs = expected.slice(0, count).map((reference, i) => [trace.events[i], reference] as const);
  const checks = [
    near('Impact count', trace.events.length, expected.length, 0),
    worst('Impact times', eventPairs.map(([a, r]) => [a.t, r.t]), timeTolerance),
    worst('Incoming velocity', eventPairs.map(([a, r]) => [a.values.incoming, r.incoming]), velocityTolerance),
    worst('Outgoing velocity', eventPairs.map(([a, r]) => [a.values.outgoing, r.outgoing]), velocityTolerance),
    worst('Energy immediately before collision', eventPairs.map(([a, r]) =>
      [a.values.beforeEnergy, 0.5 * m * r.incoming ** 2]), energyTolerance),
    worst('Energy immediately after collision', eventPairs.map(([a, r]) =>
      [a.values.afterEnergy, 0.5 * m * r.outgoing ** 2]), energyTolerance),
    worst('Rest cutoff loss', eventPairs.map(([a, r]) =>
      [a.values.cutoffLoss, 0.5 * m * (r.natural ** 2 - r.outgoing ** 2)]), energyTolerance),
    worst('Restitution energy loss', eventPairs.map(([a, r]) =>
      [a.values.restitutionLoss, 0.5 * m * (r.incoming ** 2 - r.natural ** 2)]), energyTolerance),
    flag('Ground non-penetration', trace.samples.every(sample => sample.values.height >= 0), 'A sample lies below the ground.'),
    flag('Event kinds', trace.events.every(event => event.kind === 'impact'), 'Unexpected event type.'),
    flag('Terminal condition', trace.ended === (!bounce && expected.length ? 'contact' : 'duration'), 'Incorrect termination.'),
    near('Last sample time', trace.samples.at(-1)!.t, !bounce && expected.length ? t0 : duration, timeTolerance),
    near('First contact summary', trace.summary.impactTime, expected[0]?.t ?? null, timeTolerance),
  ];

  let flight = -1;
  const pairs = trace.samples.map(sample => {
    while (bounce && flight + 1 < expected.length &&
      (expected[flight + 1].t <= sample.t ||
        (trace.events[flight + 1]?.t === sample.t &&
          Math.abs(expected[flight + 1].t - sample.t) <= timeTolerance))) flight++;
    const contact = expected[flight];
    const dt = contact ? Math.max(0, sample.t - contact.t) : sample.t;
    const startY = contact ? 0 : h;
    const startV = contact ? contact.outgoing : v;
    const acceleration = contact && startV === 0 ? 0 : -g;
    return { actual: sample.values, height: startY + startV * dt + 0.5 * acceleration * dt ** 2,
      velocity: startV + acceleration * dt, acceleration,
      energy: contact ? 0.5 * m * startV ** 2 : energy };
  });
  checks.push(
    worst('Analytic height', pairs.map(pair => [pair.actual.height, pair.height]), 1e-8),
    worst('Analytic velocity', pairs.map(pair => [pair.actual.velocity, pair.velocity]), velocityTolerance),
    worst('Acceleration by contact phase', pairs.map(pair => [pair.actual.acceleration, pair.acceleration]), 1e-12),
    worst('Mechanical energy by flight', pairs.map(pair => [pair.actual.energy, pair.energy]), energyTolerance),
  );
  if (bounce) {
    const first = expected[0];
    const last = expected.at(-1);
    checks.push(
      near('Rebound apex summary', trace.summary.firstBounceHeight,
        first && first.t + first.outgoing / g <= duration ? first.outgoing ** 2 / (2 * g) : null, 1e-8),
      near('Impact count summary', trace.summary.impactCount, expected.length, 0),
      near('Rest cutoff loss summary', trace.summary.cutoffLoss,
        last ? 0.5 * m * (last.natural ** 2 - last.outgoing ** 2) : 0, energyTolerance),
      near('Energy loss summary', trace.summary.energyLoss,
        last ? energy - 0.5 * m * last.outgoing ** 2 : 0, energyTolerance),
    );
  }
  return checks;
}
