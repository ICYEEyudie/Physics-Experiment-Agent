import type { ExperimentSpec, SimulationTrace } from '../../../contracts/types.ts';
import { near, worst } from '../../../physics-core/checks.ts';
import { axisNames } from '../spatial.ts';

export function verify({ parameters: { m1, m2, k1, k2, kc }, initial }: ExperimentSpec, trace: SimulationTrace) {
  const a = (k1 + kc) / m1;
  const d = (k2 + kc) / m2;
  const b = -kc / Math.sqrt(m1 * m2);
  const angle = .5 * Math.atan2(2 * b, a - d);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const high = Math.sqrt(a * c * c + 2 * b * c * s + d * s * s);
  const low = Math.sqrt(a * s * s - 2 * b * c * s + d * c * c);
  let energy = 0;
  const reference = axisNames.map(axis => {
    const [u, v] = [initial[axis + '1'] * Math.sqrt(m1), initial[axis + '2'] * Math.sqrt(m2)];
    const [du, dv] = [initial['v' + axis + '1'] * Math.sqrt(m1), initial['v' + axis + '2'] * Math.sqrt(m2)];
    const [h, l] = [c * u + s * v, -s * u + c * v];
    const [dh, dl] = [c * du + s * dv, -s * du + c * dv];
    energy += (dh ** 2 + dl ** 2 + (high * h) ** 2 + (low * l) ** 2) / 2;
    return (t: number) => {
      const hPos = h * Math.cos(high * t) + (dh / high) * Math.sin(high * t);
      const lPos = l * Math.cos(low * t) + (dl / low) * Math.sin(low * t);
      const hVel = -h * high * Math.sin(high * t) + dh * Math.cos(high * t);
      const lVel = -l * low * Math.sin(low * t) + dl * Math.cos(low * t);
      return { [axis + '1']: (c * hPos - s * lPos) / Math.sqrt(m1), [axis + '2']: (s * hPos + c * lPos) / Math.sqrt(m2),
        ['v' + axis + '1']: (c * hVel - s * lVel) / Math.sqrt(m1), ['v' + axis + '2']: (s * hVel + c * lVel) / Math.sqrt(m2) };
    };
  });
  const last = trace.samples.at(-1)!;
  return [
    worst('Analytic normal modes in all three components', trace.samples.flatMap(sample =>
      reference.flatMap(read => Object.entries(read(sample.t)).map(([key, value]) => [sample.values[key], value] as const))), .001),
    worst('Modal energy conservation', trace.samples.map(s => [s.values.energy, energy]), .0001),
    worst('Mass 2 speed', trace.samples.map(({ t, values }) => [values.speed2,
      Math.hypot(...reference.map((read, i) => read(t)['v' + axisNames[i] + '2']))]), .001),
    near('Initial energy', trace.summary.energyInitial, energy, .0001),
    near('Final speed of mass 2', trace.summary.finalSpeed2, Math.hypot(...reference.map((read, i) => read(last.t)['v' + axisNames[i] + '2'])), .001),
    near('Low mode', trace.summary.frequencyLow, low / (2 * Math.PI), 1e-10),
    near('High mode', trace.summary.frequencyHigh, high / (2 * Math.PI), 1e-10),
  ];
}
