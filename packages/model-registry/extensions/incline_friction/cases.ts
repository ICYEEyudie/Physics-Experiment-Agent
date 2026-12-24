import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { CandidateAcceptance } from '../../../experiment-generator/candidate.ts';
import type { Batch } from '../../lab.ts';
import { makeSpec, simulate, updateSpec, verifyTrace } from '../../index.ts';
import { frameAt } from '../../../physics-core/exports.ts';
import { exportBatch, timeline } from '../../../../scripts/browser-support.ts';

const id = 'incline_friction';
const deg = Math.PI / 180;
const critical = Math.atan(0.5);
const near = (actual: number, expected: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (±${tolerance})`);
const run = (values: Record<string, number> = {}) => simulate(updateSpec(makeSpec(id), values), true);

export const acceptance: CandidateAcceptance = {
  cases: [
    { name: 'shallow-rest', values: {} },
    { name: 'exact-threshold', values: { angle: critical } },
    { name: 'just-below-threshold', values: { angle: critical - Number.EPSILON } },
    { name: 'just-above-threshold', values: { angle: critical + Number.EPSILON } },
    { name: 'steeper-slide', values: { angle: 35 * deg } },
    { name: 'rougher-slide', values: { angle: 35 * deg, roughness: 0.65 } },
    { name: 'rough-surface-holds', values: { angle: 35 * deg, roughness: 0.85 } },
    { name: 'sliding-horizon', values: { angle: 35 * deg, duration: 0.63, step: 0.07 } },
    { name: 'flat-frictionless', values: { angle: 0, roughness: 0 } },
    { name: 'steep-frictionless', values: { angle: 60 * deg, roughness: 0, step: 0.2 } },
    { name: 'maximum-roughness', values: { angle: 60 * deg, roughness: 1.2 } },
  ],
  unitChecks() {
    const shallow = run().trace;
    const atThreshold = run({ angle: critical }).trace;
    assert.equal(shallow.summary.slipTime, null);
    assert.equal(atThreshold.summary.slipTime, null);
    assert.equal(run({ angle: critical - Number.EPSILON }).trace.summary.slipTime, null);
    assert.equal(run({ angle: critical + Number.EPSILON }).trace.summary.slipTime, 0);
    assert.ok(shallow.samples.every(({ values }) => values.distance === 0 && values.speed === 0 &&
      values.frictionForce === values.driveForce && values.staticLimit > values.frictionForce));
    const slide = run({ angle: 35 * deg });
    const speed = slide.trace.summary.peakSpeed!;
    const rougher = run({ angle: 35 * deg, roughness: 0.65 }).trace;
    assert.ok(speed > rougher.summary.peakSpeed! && rougher.summary.peakSpeed! > 0);
    assert.ok(run({ angle: 45 * deg }).trace.summary.peakSpeed! > speed);
    assert.ok(rougher.summary.criticalAngle! > slide.trace.summary.criticalAngle!);
    assert.equal(run({ angle: 35 * deg, roughness: 0.85 }).trace.summary.slipTime, null);
    assert.equal(run({ angle: 0, roughness: 0 }).trace.summary.slipTime, null);
    const short = run({ angle: 35 * deg, duration: 0.63, step: 0.07 }).trace;
    assert.equal(short.summary.endTime, null);
    assert.equal(short.samples.at(-1)!.t, 0.63);
    near(frameAt(slide.trace, 0.8)!.values.speed, 2 * frameAt(slide.trace, 0.4)!.values.speed);
    assert.deepEqual(slide.trace.events.map(event => event.kind), ['slip', 'ramp_end']);
    assert.equal(slide.trace.samples.at(-1)!.values.distance, 2.4);
    assert.equal(run({ angle: 35 * deg, duration: slide.trace.summary.endTime! }).trace.ended, 'contact');
    for (const invalid of [{ angle: -0.01 }, { angle: 61 * deg }, { roughness: -0.01 },
      { roughness: 1.21 }, { roughness: Infinity }, { angle: NaN }] as Record<string, number>[]) {
      assert.throws(() => run(invalid));
    }
    for (const tamper of [
      (trace: typeof slide.trace) => { trace.samples[10].values.distance += 0.002; },
      (trace: typeof slide.trace) => { trace.samples[10].values.speed += 0.2; },
      (trace: typeof slide.trace) => { trace.samples[10].values.speed = NaN; },
      (trace: typeof slide.trace) => { trace.summary.slipTime = null; },
      (trace: typeof slide.trace) => { trace.events.pop(); },
      (trace: typeof slide.trace) => { trace.samples[10].t = trace.samples[9].t; },
    ]) {
      const fake = structuredClone(slide.trace);
      tamper(fake);
      if (Number.isNaN(fake.samples[10].values.speed)) {
        assert.throws(() => verifyTrace(slide.spec, fake));
      } else {
        assert.equal(verifyTrace(slide.spec, fake).status, 'FAIL');
      }
    }
  },
  async browserChecks(page, host, out) {
    const comparison = 35 * deg;
    await page.goto(`${host}/?preview=${id}&compare=angle&value=${comparison}`);
    const scenes = page.locator(`[data-testid=scene][data-model=${id}][data-meshes]`);
    await scenes.nth(1).waitFor();
    const batch: Batch = JSON.parse(await exportBatch(page));
    const [rest, sliding] = batch.runs;
    assert.equal(rest.trace.summary.slipTime, null);
    assert.equal(sliding.trace.summary.slipTime, 0);
    assert.deepEqual(batch.runs.map(run => run.verification.status), ['PASS', 'PASS']);

    type Mesh = { position: number[]; corners: number[][] };
    const getMeshes = async (trial: number): Promise<Record<string, Mesh>> =>
      JSON.parse((await scenes.nth(trial).getAttribute('data-meshes'))!);
    const initial = await getMeshes(1);
    const restStart = await getMeshes(0);
    await page.getByRole('button', { name: '播放', exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-testid=clock]')?.textContent?.split(' ')[0]) > 0.1);
    await timeline(page, 0.8);
    const moved = await getMeshes(1);
    const restLater = await getMeshes(0);
    assert.deepEqual(restStart.block.position, restLater.block.position);
    assert.deepEqual(initial.ramp, moved.ramp);
    const [top, bottom] = [moved.ramp.corners[1], moved.ramp.corners[3]];
    const dx = bottom[0] - top[0];
    const dy = bottom[1] - top[1];
    const length = Math.hypot(dx, dy);
    near(Math.atan2(-dy, dx), comparison);
    const along = (point: number[], origin: number[]) => ((point[0] - origin[0]) * dx + (point[1] - origin[1]) * dy) / length;
    const normal = (point: number[]) => ((point[1] - top[1]) * dx - (point[0] - top[0]) * dy) / length;
    for (const i of [0, 2]) near(normal(moved.block.corners[i]), 0);
    near(along(moved.block.position, initial.block.position), 0.5 * 9.81 *
      (Math.sin(comparison) - 0.375 * Math.cos(comparison)) * 0.8 ** 2);
    assert.equal(await scenes.nth(1).getAttribute('data-run'), sliding.trace.runId);
    await timeline(page, sliding.trace.summary.endTime!);
    near(along((await getMeshes(1)).block.corners[2], bottom), 0);
    await timeline(page, 0.8);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(out, 'candidate-incline.png'), fullPage: true });

    await page.getByRole('slider', { name: '斜面角度滑杆', exact: true }).press('ArrowRight');
    await page.getByRole('spinbutton', { name: '粗糙度 μₛ', exact: true }).fill('0.85');
    await page.getByRole('button', { name: '重新计算' }).click();
    await page.locator(`[data-run="${batch.id}"]`).waitFor({ state: 'detached' });
    await scenes.nth(1).waitFor();
    const updated: Batch = JSON.parse(await exportBatch(page));
    assert.notEqual(updated.id, batch.id);
    near(updated.runs[0].spec.parameters.angle, 20.1 * deg);
    assert.ok(updated.runs.every(item => item.spec.parameters.roughness === 0.85 && item.trace.summary.slipTime === null));
    assert.deepEqual(await page.getByTestId('motion-state').allTextContents(), ['静止', '静止']);
  },
};
