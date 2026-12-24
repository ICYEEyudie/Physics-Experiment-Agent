import assert from 'node:assert/strict';
import { spatialAcceptance } from '../spatial-acceptance.ts';
import { makeSpec, simulate, updateSpec } from '../../index.ts';
export const acceptance = spatialAcceptance('spatial_incline', 'block', 'crossSpeed', .3, [
  { name: 'side-edge-first', values: { crossSpeed: 2 } },
  { name: 'negative-side-edge', values: { crossSpeed: -2.5 } },
  { name: 'bottom-edge-first', values: { crossSpeed: .2 } },
  { name: 'subcritical-rest', values: { angle: .3, roughness: .65, downSpeed: 0, crossSpeed: 0 } },
  { name: 'exact-critical-angle', values: { angle: Math.atan(.65), roughness: .65, downSpeed: 0, crossSpeed: 0, duration: 60 } },
  { name: 'gravity-release', values: { angle: .7, roughness: .5, downSpeed: 0, crossSpeed: 0 } },
  { name: 'near-stall-oblique-launch', values: { angle: .27, roughness: .35, downSpeed: .05, crossSpeed: .05 } },
], 'cross', run => {
  assert.ok(run.trace.summary.exitTime !== null);
  assert.throws(() => updateSpec(run.spec, { angle: .1 }));
  const reverse = simulate(updateSpec(makeSpec(run.spec.model.id), { crossSpeed: -1.05 }), true);
  assert.ok(Math.abs(reverse.trace.summary.finalCross! + run.trace.summary.finalCross!) < 1e-8);
});
