import assert from 'node:assert/strict';
import { spatialAcceptance } from '../spatial-acceptance.ts';
import { makeSpec, simulate, updateSpec } from '../../index.ts';

export const acceptance = spatialAcceptance('spherical_pendulum', 'bob', 'tangentSpeed', 1.2, [
  { name: 'precessing-swing', values: {} },
  { name: 'planar-release', values: { azimuth: 0, tangentSpeed: 0 } },
  { name: 'vertical-equilibrium', values: { tilt: 0, radialSpeed: 0, tangentSpeed: 0 } },
  { name: 'conical-orbit', values: { tilt: .3, length: 1.1, radialSpeed: 0, tangentSpeed: Math.sin(.3) * Math.sqrt(9.81 * 1.1 / Math.cos(.3)) } },
  { name: 'short-and-fast', values: { length: .4, gravity: 20, tilt: 1, tangentSpeed: -2, radialSpeed: 1.5, duration: 60 } },
], 'z', run => {
  assert.ok(run.trace.summary.angularMomentumY! < 0);
  const circular = simulate(updateSpec(makeSpec(run.spec.model.id), {
    tilt: .3, length: 1.1, radialSpeed: 0, tangentSpeed: Math.sin(.3) * Math.sqrt(9.81 * 1.1 / Math.cos(.3)),
  }), true);
  assert.ok(Math.abs(circular.trace.summary.maxTilt! - .3) < 1e-6);
});
