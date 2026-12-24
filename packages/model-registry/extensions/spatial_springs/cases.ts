import assert from 'node:assert/strict';
import { spatialAcceptance } from '../spatial-acceptance.ts';
export const acceptance = spatialAcceptance('spatial_springs', 'mass1', 'kc', 18, [
  { name: 'three-axis-release', values: {} },
  { name: 'asymmetric-masses', values: { m1: .7, m2: 4.3, k1: 8, k2: 19, kc: 33 } },
  { name: 'high-stiffness', values: { m1: .4, m2: .4, k1: 50, k2: 50, kc: 50, duration: 18 } },
  { name: 'rest-at-equilibrium', values: Object.fromEntries(['x1','y1','z1','x2','y2','z2','vx1','vy1','vz1','vx2','vy2','vz2'].map(k => [k,0])) },
], 'y2', run => {
  assert.ok(run.trace.summary.frequencyHigh! > run.trace.summary.frequencyLow!);
  assert.ok(run.trace.summary.energyInitial! > 0);
});
