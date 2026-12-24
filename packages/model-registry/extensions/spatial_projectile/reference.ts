import type { ExperimentSpec, SimulationTrace } from '../../../contracts/types.ts';
import { verifyFall } from '../../../physics-core/models/fall-reference.ts';
import { near, worst } from '../../../physics-core/checks.ts';

export function verify(spec: ExperimentSpec, trace: SimulationTrace) {
  const { vx, vz, height, velocity } = spec.initial;
  const g = spec.parameters.gravity;
  const { ax, mass } = spec.parameters;
  const xAt = (t: number) => vx * t + .5 * ax * t ** 2;
  const root = (velocity + Math.sqrt(velocity ** 2 + 2 * g * height)) / g;
  const contact = trace.summary.impactTime === null ? null : root;
  const end = spec.solver.duration;
  const projected = { ...trace, samples: trace.samples.map(({ t, values }) => ({ t,
    values: { height: values.height, velocity: values.velocity, acceleration: values.acceleration, energy: values.energy - mass * ((vx + ax * t) ** 2 + vz ** 2) / 2 },
  })) };
  return [
    ...verifyFall(spec, projected, true),
    worst('Independent horizontal kinematics', trace.samples.flatMap(({ t, values: v }) =>
      [[v.x, xAt(t)], [v.z, vz * t], [v.vx, vx + ax * t], [v.vz, vz], [v.horizontalRange, Math.hypot(v.x, v.z)]] as const), 1e-9),
    worst('3D speed', trace.samples.map(({ t, values: v }) => [v.totalSpeed, Math.sqrt((vx + ax * t) ** 2 + v.velocity ** 2 + vz ** 2)]), 1e-10),
    near('Impact coordinate x', trace.summary.impactX, contact === null ? null : xAt(contact), 1e-8),
    near('Impact coordinate z', trace.summary.impactZ, contact === null ? null : vz * contact, 1e-8),
    near('Impact horizontal range', trace.summary.impactRange, contact === null ? null : Math.hypot(xAt(contact), vz * contact), 1e-8),
    near('Final horizontal range', trace.summary.finalRange, Math.hypot(xAt(end), vz * end), 1e-8),
  ];
}
