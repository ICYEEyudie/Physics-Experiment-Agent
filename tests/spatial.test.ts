import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSpec, simulate, updateSpec } from '../packages/model-registry/index.ts';
import { frameAt } from '../packages/physics-core/exports.ts';

test('interpolation preserves horizontal energy on the incoming side of a spatial impact', () => {
  const spec = updateSpec(makeSpec('spatial_projectile'), { ax: 0, restitution: .4 });
  const run = simulate(spec, true);
  const impact = run.trace.events[0];
  const eventIndex = run.trace.samples.findIndex(sample => sample.t === impact.t);
  const left = run.trace.samples[eventIndex - 1];
  const nearContact = frameAt(run.trace, (left.t + impact.t) / 2)!;
  assert.ok(Math.abs(nearContact.values.energy - left.values.energy) < 1e-9);
  assert.ok(run.trace.samples[eventIndex].values.energy < nearContact.values.energy);
  const tangential = Math.hypot(spec.initial.vx, spec.initial.vz);
  assert.ok(nearContact.values.totalSpeed > tangential);
});
