import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { CandidateAcceptance } from '../../../experiment-generator/candidate.ts';
import type { Batch } from '../../lab.ts';
import { makeSpec, simulate, updateSpec, verifyTrace } from '../../index.ts';
import { frameAt } from '../../../physics-core/exports.ts';
import { exportBatch, timeline } from '../../../../scripts/browser-support.ts';

const id = 'small_angle_pendulum';
const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (±${tolerance})`);
const run = (values: Record<string, number> = {}) => simulate(updateSpec(makeSpec(id), values), true);

export const acceptance: CandidateAcceptance = {
  cases: [
    { name: 'one-meter', values: {} },
    { name: 'long-pendulum', values: { length: 2.25 } },
    { name: 'heavy-bob', values: { mass: 6 } },
    { name: 'lower-gravity', values: { gravity: 4.905 } },
    { name: 'initial-angular-rate', values: { length: 0.73, angle: 0.03, angularVelocity: -0.25, step: 0.019 } },
    { name: 'period-not-observed', values: { length: 4, duration: 1 } },
    { name: 'stationary-bob', values: { angle: 0, angularVelocity: 0 } },
  ],
  unitChecks() {
    const baseline = run();
    const long = run({ length: 2.25 });
    const heavy = run({ mass: 6 });
    const lowGravity = run({ gravity: 4.905 });
    const period = baseline.trace.summary.period!;
    near(long.trace.summary.period! / period, 1.5, 2e-6);
    near(lowGravity.trace.summary.period! / period, Math.SQRT2, 2e-6);
    near(heavy.trace.summary.period!, period, 1e-12);
    near(heavy.trace.samples[100].values.energy / baseline.trace.samples[100].values.energy, 6, 1e-10);
    for (const sample of long.trace.samples) near(Math.hypot(sample.values.bobX, sample.values.bobY), 2.25, 1e-12);
    const illegal: Record<string, number>[] = [{ length: -1 }, { length: 0 }, { length: Infinity }, { gravity: 0 },
      { angle: 0.21 }, { angle: 0.19, angularVelocity: 1.7 }];
    for (const invalid of illegal) assert.throws(() => run(invalid));
    assert.equal(run({ duration: 0.4 }).trace.summary.period, null);
    assert.equal(run({ angle: 0 }).trace.summary.period, null);
    const fake = structuredClone(baseline.trace);
    fake.samples[12].values.bobX = 10;
    assert.equal(verifyTrace(baseline.spec, fake).status, 'FAIL');
  },
  async browserChecks(page, host, out) {
    await page.goto(`${host}/?preview=${id}&compare=length&value=2.25`);
    const selector = page.locator(`[data-testid=scene][data-model=${id}][data-meshes]`);
    await selector.nth(1).waitFor();
    const pair: Batch = JSON.parse(await exportBatch(page));
    assert.equal(pair.runs.length, 2);
    assert.notEqual(pair.runs[0].trace.runId, pair.runs[1].trace.runId);
    const at = 0.427;
    await timeline(page, at);
    type Mesh = { position: number[]; from: number[]; to: number[] };
    for (const [index, run] of pair.runs.entries()) {
      const scene = selector.nth(index);
      assert.equal(await scene.getAttribute('data-run'), run.trace.runId);
      const { pivot, bob, string }: Record<string, Mesh> = JSON.parse((await scene.getAttribute('data-meshes'))!);
      const dx = bob.position[0] - pivot.position[0];
      const dy = bob.position[1] - pivot.position[1];
      near(Math.hypot(dx, dy), run.spec.parameters.length, 1e-12);
      near(Math.atan2(dx, -dy), frameAt(run.trace, at)!.values.angle, 1e-12);
      for (let axis = 0; axis < 3; axis++) {
        near(string.from[axis], pivot.position[axis], 1e-12);
        near(string.to[axis], bob.position[axis], 1e-12);
      }
    }
    near(pair.runs[1].trace.summary.period! / pair.runs[0].trace.summary.period!, 1.5, 2e-6);
    await page.getByRole('spinbutton', { name: 'Comparison length' }).fill('3.24');
    await page.getByRole('button', { name: 'Recalculate' }).click();
    await page.waitForFunction(([modelId, last]) => document.querySelector(`[data-model=${modelId}]`)?.getAttribute('data-run') !== last,
      [id, pair.id]);
    const updated: Batch = JSON.parse(await exportBatch(page));
    assert.equal(updated.runs[1].spec.parameters.length, 3.24);
    assert.notEqual(updated.id, pair.id);
    near(updated.runs[1].trace.summary.period! / updated.runs[0].trace.summary.period!, 1.8, 3e-6);
    await page.screenshot({ path: join(out, 'candidate-pendulum.png'), fullPage: true });
  },
};
