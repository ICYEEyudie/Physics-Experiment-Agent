import type { ExperimentSpec, SimulationTrace } from '../../contracts/types.ts';
import { flag, near, worst } from '../checks.ts';

export function oscillatorReference(spec: ExperimentSpec) {
  const { m1, m2, k1, k2, kc } = spec.parameters;
  const { x1, x2, v1, v2 } = spec.initial;
  // Project mass-weighted coordinates onto the orthonormal eigenvectors of M^(-1/2) K M^(-1/2).
  const A = (k1 + kc) / m1;
  const B = -kc / Math.sqrt(m1 * m2);
  const D = (k2 + kc) / m2;
  const phi = Math.atan2(2 * B, A - D) / 2;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const high = Math.sqrt(c * c * A + 2 * s * c * B + s * s * D);
  const low = Math.sqrt(s * s * A - 2 * s * c * B + c * c * D);
  const qHigh = c * Math.sqrt(m1) * x1 + s * Math.sqrt(m2) * x2;
  const qLow = -s * Math.sqrt(m1) * x1 + c * Math.sqrt(m2) * x2;
  const uHigh = c * Math.sqrt(m1) * v1 + s * Math.sqrt(m2) * v2;
  const uLow = -s * Math.sqrt(m1) * v1 + c * Math.sqrt(m2) * v2;
  function at(t: number) {
    const h = qHigh * Math.cos(high * t) + uHigh * Math.sin(high * t) / high;
    const l = qLow * Math.cos(low * t) + uLow * Math.sin(low * t) / low;
    const dh = uHigh * Math.cos(high * t) - qHigh * high * Math.sin(high * t);
    const dl = uLow * Math.cos(low * t) - qLow * low * Math.sin(low * t);
    const x1 = (c * h - s * l) / Math.sqrt(m1);
    const x2 = (s * h + c * l) / Math.sqrt(m2);
    const v1 = (c * dh - s * dl) / Math.sqrt(m1);
    const v2 = (s * dh + c * dl) / Math.sqrt(m2);
    const a1 = (-c * h * high ** 2 + s * l * low ** 2) / Math.sqrt(m1);
    const a2 = (-s * h * high ** 2 - c * l * low ** 2) / Math.sqrt(m2);
    const coupling = 0.5 * kc * (x1 - x2) ** 2;
    const left = 0.5 * (m1 * v1 ** 2 + k1 * x1 ** 2);
    const right = 0.5 * (m2 * v2 ** 2 + k2 * x2 ** 2);
    return { x1, x2, v1, v2, a1, a2, energy1: left + coupling / 2,
      energy2: right + coupling / 2, energy: left + right + coupling };
  }
  return { at, low, high, energy: (uLow ** 2 + uHigh ** 2 + (low * qLow) ** 2 + (high * qHigh) ** 2) / 2 };
}

export function verifyOscillator(spec: ExperimentSpec, trace: SimulationTrace) {
  const reference = oscillatorReference(spec);
  const { low, high } = reference;
  const expected = trace.samples.map(sample => reference.at(sample.t));
  type Key = keyof typeof expected[number];
  // RK4 phase drift is O(T * omega * (omega * dt)^4). Convert to each
  // channel's physical units using bounds from the conserved initial energy.
  const phase = 2e-10 + 1.25 * spec.solver.duration * high *
    Math.min(spec.solver.step * high, 0.035) ** 4 / 100;
  const x = Math.sqrt(2 * reference.energy / Math.min(spec.parameters.k1, spec.parameters.k2));
  const v = Math.sqrt(2 * reference.energy / Math.min(spec.parameters.m1, spec.parameters.m2));
  const scales: Record<Key, number> = {
    x1: x, x2: x, v1: v, v2: v, a1: v * high, a2: v * high,
    energy1: 4 * reference.energy, energy2: 4 * reference.energy, energy: reference.energy,
  };
  return [
    ...Object.entries(scales).map(([key, scale]) => worst(`Modal reference ${key}`,
      trace.samples.map(({ values }, i) => [values[key], expected[i][key as Key]]), phase * scale + 1e-11)),
    worst('Conservation of total energy', trace.samples.map(({ values }) => [values.energy, reference.energy]),
      2e-6 * reference.energy + 1e-10),
    near('Lower normal frequency', trace.summary.frequencyLow, low / (2 * Math.PI), 2e-12),
    near('Upper normal frequency', trace.summary.frequencyHigh, high / (2 * Math.PI), 2e-12),
    near('Modal beat period', trace.summary.beatPeriod,
      high - low > 1e-12 ? 2 * Math.PI / (high - low) : null,
      high - low > 1e-12 ? 1e-9 / (high - low) ** 2 : 0),
    near('Simulation final time', trace.samples.at(-1)!.t, spec.solver.duration, 1e-12),
    flag('Oscillator has uninterrupted motion', trace.ended === 'duration' && !trace.events.length, 'Unexpected termination or event.'),
  ];
}
