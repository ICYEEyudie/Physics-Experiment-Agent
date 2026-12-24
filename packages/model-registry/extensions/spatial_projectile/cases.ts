import assert from 'node:assert/strict';
import { spatialAcceptance } from '../spatial-acceptance.ts';
export const acceptance = spatialAcceptance('spatial_projectile', 'ball', 'restitution', .32, [
  { name: 'oblique-rebounds', values: {} },
  { name: 'smooth-floor-no-bounce', values: { restitution: 0, vx: -3, vz: 1.5, ax: .2 } },
  { name: 'no-contact-yet', values: { height: 15, duration: .2, vz: 0, ax: 0 } },
  { name: 'perfect-rebound', values: { restitution: 1, ax: -2.4 } },
], 'z', run => {
  assert.ok(run.trace.events.length >= 2);
  assert.ok(run.trace.summary.impactX! > 0 && run.trace.summary.impactZ! < 0);
  assert.ok(run.trace.summary.firstBounceHeight! > 0);
});
