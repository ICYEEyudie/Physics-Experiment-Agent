import type { Run, Sample, SimulationTrace } from '../contracts/types.ts';

export function toCSV(runs: Run[]): string {
  const keys = [...new Set(runs.flatMap(run => Object.keys(run.trace.samples[0].values)))];
  const header = ['runId', 'model_id', 't_s', ...keys];
  const rows = runs.flatMap(({ trace }) => trace.samples.map(({ t, values }) =>
    [trace.runId, trace.model.id, t, ...keys.map(key => values[key] ?? '')].join(',')));
  return [header.join(','), ...rows].join('\n') + '\n';
}

export function frameAt(trace: SimulationTrace, t: number, freeze = false): Sample | undefined {
  const samples = trace.samples;
  const last = samples.at(-1)!;
  if (t >= last.t) return t === last.t || freeze ? last : undefined;
  if (t <= 0) return samples[0];
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const left = samples[lo];
  const right = samples[hi];
  const fraction = (t - left.t) / (right.t - left.t);
  const event = trace.events.find(item => item.t === right.t && item.kind === 'impact');
  // Spatial rebound events store their normal energy separately from tangential motion.
  const spatialImpact = trace.model.id === 'spatial_projectile' ? event : undefined;
  const horizontalEnergy = spatialImpact ? right.values.energy - spatialImpact.values.afterEnergy : 0;
  const values = Object.fromEntries(Object.entries(left.values).map(([key, value]) => {
    const before = key === 'velocity' ? event?.values.incoming :
      key === 'energy' && event ? event.values.beforeEnergy + horizontalEnergy :
      key === 'totalSpeed' && spatialImpact ? Math.hypot(right.values.vx, spatialImpact.values.incoming, right.values.vz) :
      key === 'acceleration' && event ? value : undefined;
    return [key, value + fraction * ((before ?? right.values[key]) - value)];
  }));
  return { t, values };
}
