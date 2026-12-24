import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases } from '../examples/benchmarks.ts';
import { getModel, makeSpec, simulate, updateSpec, verifyTrace } from '../packages/model-registry/index.ts';
import { oscillatorReference } from '../packages/physics-core/models/oscillator-reference.ts';
import { frameAt } from '../packages/physics-core/exports.ts';

const fall = 'ideal_free_fall';
const bounce = 'free_fall_with_restitution';
const osc = 'coupled_oscillator_three_spring';
const run = (model: string, values: Record<string, number> = {}) => simulate(updateSpec(makeSpec(model), values));

for (const entry of cases) {
  test(`independent reference: ${entry.id}`, () => {
    const result = run(entry.model, entry.values);
    assert.equal(result.verification.status, 'PASS');
    assert.equal(result.verification.runId, result.trace.runId);
  });
}
test('mass changes energy and leaves identical height, speed and contact time', () => {
  const light = run(fall);
  const heavy = run(fall, { mass: 10 });
  assert.equal(light.trace.summary.impactTime, heavy.trace.summary.impactTime);
  const state = (result: typeof light) => result.trace.samples.map(({ t, values }) => [t, values.height, values.velocity]);
  assert.deepEqual(state(light), state(heavy));
  assert.ok(Math.abs(heavy.trace.samples[0].values.energy / light.trace.samples[0].values.energy - 10) < 1e-12);
});
test('ideal contact freezes only the rendered pose', () => {
  const { trace } = run(fall);
  assert.equal(trace.ended, 'contact');
  assert.equal(trace.samples.at(-1)!.values.height, 0);
  assert.equal(frameAt(trace, 3), undefined);
  assert.equal(frameAt(trace, 3, true)?.t, trace.summary.impactTime);
});
test('impact chronology and energy budget for dissipative and elastic contacts', () => {
  for (const restitution of [0, 0.5, 0.8, 1]) {
    const { trace } = run(bounce, { restitution, duration: 40 });
    assert.ok(trace.events.length > 0);
    const apexes = trace.events.map(event => event.values.outgoing ** 2 / (2 * 9.81));
    assert.ok(apexes.every((height, i) => i === 0 || height <= apexes[i - 1] + 1e-10));
    if (restitution === 1) {
      assert.equal(trace.summary.cutoffLoss, 0);
      assert.ok(Math.abs(trace.summary.energyLoss!) < 1e-8);
    } else {
      assert.equal(trace.samples.at(-1)!.values.velocity, 0);
      assert.ok(trace.summary.energyLoss! > 0);
    }
    const hit = trace.events[0];
    const before = frameAt(trace, hit.t - 1e-8)!.values.velocity;
    assert.ok(Math.abs(before - hit.values.incoming) < 1e-6);
    assert.equal(frameAt(trace, hit.t)!.values.velocity, hit.values.outgoing);
  }
});
test('ground edge cases distinguish release and immediate impact', () => {
  assert.equal(run(fall, { height: 0 }).trace.samples.length, 1);
  assert.equal(run(bounce, { height: 0 }).trace.events.length, 1);
  assert.equal(run(bounce, { height: 0, velocity: -1 }).trace.events[0].t, 0);
  assert.ok(run(bounce, { height: 0, velocity: 1 }).trace.events[0].t > 0);
  assert.ok(run(bounce, { height: 0.00001 }).trace.summary.cutoffLoss! > 0);
});
test('coupled normal-mode preset uses the asymmetric eigenvector', () => {
  const spec = updateSpec(makeSpec(osc), { m1: 2, k2: 20 });
  for (const mode of ['in_phase', 'anti_phase']) {
    const result = simulate(updateSpec(spec, getModel(osc).presets![mode].values(spec)));
    const { x1, x2 } = result.spec.initial;
    assert.ok(result.trace.samples.every(({ values }) => Math.abs(values.x1 * x2 - values.x2 * x1) < 1e-6));
  }
});
test('stiffer coupling gives an earlier observed transfer peak in the benchmark', () => {
  const weak = run(osc, { kc: 1, duration: 29 }).trace.summary.energyTransferTime;
  const strong = run(osc, { kc: 5 }).trace.summary.energyTransferTime;
  assert.ok(weak !== null && strong !== null && strong < weak, JSON.stringify({ weak, strong }));
});
test('RK4 step halving reduces analytic endpoint error at fourth order', () => {
  const error = (step: number) => {
    const { trace, spec } = run(osc, { duration: 2, step });
    return Math.abs(trace.samples.at(-1)!.values.v1 - oscillatorReference(spec).at(2).v1);
  };
  const coarse = error(0.008);
  const fine = error(0.004);
  assert.ok(coarse / fine > 12 && coarse / fine < 20, JSON.stringify({ coarse, fine }));
});
test('range, schema, unit, compute budget and finite-number validation', () => {
  for (const mass of [NaN, Infinity, -Infinity, -2, 1e300]) assert.throws(() => run(fall, { mass }));
  assert.throws(() => run(bounce, { restitution: 1.1 }));
  assert.throws(() => run(fall, { duration: 60, step: 0.001 }));
  assert.throws(() => run(fall, { unknown: 2 }));
  const spec = makeSpec(fall);
  spec.units.height = 'cm';
  assert.throws(() => simulate(spec), /Expected m/);
  assert.throws(() => simulate({ ...makeSpec(fall), shell: 'whoami' }), /additional/);
});
test('independent verification rejects fabricated position, energy, events and malformed numbers', () => {
  const { spec, trace } = run(bounce);
  const position = structuredClone(trace);
  position.samples[20].values.height -= 1;
  assert.equal(verifyTrace(spec, position).status, 'FAIL');
  const energy = structuredClone(trace);
  energy.samples[10].values.energy *= 2;
  assert.equal(verifyTrace(spec, energy).status, 'FAIL');
  const event = structuredClone(trace);
  event.events[0].values.cutoffLoss = 2;
  assert.equal(verifyTrace(spec, event).status, 'FAIL');
  const malformed = structuredClone(trace);
  malformed.samples[1].values.velocity = Infinity;
  assert.throws(() => verifyTrace(spec, malformed));
});
test('dimensioned energy scales with mass at fixed fall state', () => {
  const { spec, trace } = run(fall, { mass: 3, gravity: 4, height: 5, velocity: 2 });
  assert.equal(spec.units.gravity, 'm/s²');
  assert.equal(trace.samples[0].values.energy, 3 * (4 * 5 + 2 ** 2 / 2));
});
