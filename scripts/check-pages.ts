import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { servePages } from './serve-pages.ts';
import { exportBatch, timeline } from './browser-support.ts';
import type { Batch } from '../packages/model-registry/lab.ts';

const docs = process.argv[2] ?? 'docs';
const evidence = process.argv[3] ?? 'data/pages-verification';
await mkdir(evidence, { recursive: true });
const { server, url } = await servePages(docs, 0, '/physics-experiment-agent/');
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const tests: string[] = [];
const errors: string[] = [];
const prohibited: string[] = [];
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
  await page.route('**/*', route => {
    const path = route.request().url();
    if (path.startsWith(url) && !new URL(path).pathname.includes('/api/')) return route.continue();
    prohibited.push(path);
    return route.abort();
  });

  assert.equal((await page.goto(url))?.status(), 200);
  const navigation = page.getByRole('navigation', { name: 'Experiments', exact: true });
  const models = [
    ['Fall & rebound', 'spatial_projectile', 'Compare horizontal drive'],
    ['Coupled springs', 'spatial_springs', 'Compare coupling stiffness'],
    ['Spherical pendulum', 'spherical_pendulum', 'Compare spatial and planar swings'],
    ['Incline friction', 'spatial_incline', 'Compare bottom and side exits'],
  ];
  for (const [title, id, example] of models) {
    await navigation.getByRole('button', { name: title, exact: true }).click();
    await page.locator(`[data-testid=scene][data-model="${id}"] canvas`).waitFor();
    await page.getByRole('link', { name: example, exact: true }).click();
    await page.waitForURL('**/?experiment=*');
    await page.getByTestId('scene').nth(1).locator('canvas').waitFor();
    const batch: Batch = JSON.parse(await exportBatch(page));
    assert.equal(batch.config.selected, id);
    assert.equal(batch.runs.length, 2);
    assert.ok(batch.runs.every(run => run.verification.status === 'PASS'));
    await timeline(page, .25);
    assert.ok((await exportBatch(page, 'CSV')).includes(batch.runs[1].trace.runId));
    if (id === 'spatial_incline') {
      assert.deepEqual(batch.runs.map(run => run.trace.summary.sideExit), [0, 1]);
      const before = batch.id;
      await page.locator('[data-field="crossSpeed"]').first().fill('0.40');
      await page.getByRole('button', { name: 'Recalculate', exact: true }).click();
      await page.locator(`[data-run="${before}"]`).waitFor({ state: 'detached' });
      const updated: Batch = JSON.parse(await exportBatch(page));
      assert.equal(updated.runs[0].spec.initial.crossSpeed, .4);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: join(evidence, 'website.png') });
    }
    tests.push(id + ': deep link, both WebGL scenes, scrubber, independent verification, JSON and CSV');
  }
  await page.getByRole('link', { name: 'Original experiments', exact: true }).click();
  await page.locator('[data-model=ideal_free_fall] canvas').waitFor();
  await page.getByRole('link', { name: 'Physics Experiment Lab home' }).click();
  await page.locator('[data-model=spatial_projectile] canvas').waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(prohibited, []);
  tests.push('Navigation stayed under the GitHub Pages project prefix, with zero backend requests');
  await writeFile(join(evidence, 'browser-acceptance.json'), JSON.stringify({
    status: 'PASS', browser: browser.version(), testedPrefix: new URL(url).pathname, tests, errors, prohibited,
  }, null, 2) + '\n');
  console.log('PASS', tests.join('\nPASS '));
} finally {
  await browser?.close();
  server.close();
}
