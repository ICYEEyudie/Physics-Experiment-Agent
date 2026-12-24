import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { CandidateAcceptance } from '../../experiment-generator/candidate.ts';
import { makeSpec, simulate, updateSpec, verifyTrace } from '../index.ts';
import type { Batch } from '../lab.ts';
import { worldPosition } from '../model.ts';
import { exportBatch, timeline } from '../../../scripts/browser-support.ts';

export function spatialAcceptance(id: string, objectId: string, inputKey: string, inputValue: number,
  cases: CandidateAcceptance['cases'], perturbChannel: string,
  compare: (reference: ReturnType<typeof simulate>) => void): CandidateAcceptance {
  return {
    cases,
    unitChecks() {
      const reference = simulate(makeSpec(id), true);
      compare(reference);
      const damaged = structuredClone(reference.trace);
      damaged.samples[Math.floor(damaged.samples.length / 2)].values[perturbChannel] += 0.08;
      assert.equal(verifyTrace(reference.spec, damaged).status, 'FAIL');
      assert.throws(() => updateSpec(reference.spec, { [inputKey]: -9999 }));
    },
    async browserChecks(page, host, out) {
      await page.goto(host + '/?preview=' + id);
      const scene = page.getByTestId('scene');
      await scene.locator('canvas').waitFor();
      const { runs: [run] }: Batch = JSON.parse(await exportBatch(page));
      assert.equal(run.verification.status, 'PASS');
      const binding = run.scene.objects.find(object => object.id === objectId)!.position;
      const sample = run.trace.samples.find(s => s.t >= .24)!;
      await timeline(page, sample.t);
      const meshes = JSON.parse((await scene.getAttribute('data-meshes'))!);
      const expected = worldPosition(binding, sample.values, run.scene.metersToWorld);
      const start = worldPosition(binding, run.trace.samples[0].values, run.scene.metersToWorld);
      const actual = meshes[objectId].position as number[];
      actual.forEach((n, axis) => assert.ok(Math.abs(n - expected[axis]) < .002));
      assert.equal(actual.filter((n, axis) => Math.abs(n - start[axis]) > .006).length, 3,
        'Expected visible displacement on all three world axes.');
      const camera = await scene.getAttribute('data-camera-position');
      const canvas = scene.locator('canvas');
      await canvas.scrollIntoViewIfNeeded();
      const rect = (await canvas.boundingBox())!;
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width / 2 + 48, rect.y + rect.height / 2 - 30, { steps: 5 });
      await page.mouse.up();
      await page.waitForFunction(original => document.querySelector('[data-testid=scene]')?.getAttribute('data-camera-position') !== original, camera);
      await page.getByRole('button', { name: 'Reset view' }).click();
      const reset = JSON.parse((await scene.getAttribute('data-camera-position'))!) as number[];
      reset.forEach((n, i) => assert.ok(Math.abs(n - JSON.parse(camera!)[i]) < 1e-8));
      await page.screenshot({ path: join(out, 'scene.png') });
      await page.locator(`input[data-field="${inputKey}"]`).fill(String(inputValue));
      await page.getByRole('button', { name: 'Recalculate', exact: true }).click();
      await page.locator(`[data-run="${run.trace.runId}"]`).waitFor({ state: 'detached' });
      const updated: Batch = JSON.parse(await exportBatch(page));
      assert.notEqual(updated.id, run.trace.runId);
      const next = updated.runs[0];
      assert.equal(next.spec.initial[inputKey] ?? next.spec.parameters[inputKey], inputValue);
      assert.equal(next.verification.status, 'PASS');
      const csv = await exportBatch(page, 'CSV');
      assert.ok(csv.includes(perturbChannel) && csv.includes(next.trace.runId));
    },
  };
}
