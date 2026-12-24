import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cases } from '../examples/benchmarks.ts';
import { makeSpec, simulate, updateSpec } from '../packages/model-registry/index.ts';
import { toCSV } from '../packages/physics-core/exports.ts';

const root = 'evaluation/results/stage1';
await mkdir(root, { recursive: true });
const out = process.argv[2] ?? await mkdtemp(join(root, `${new Date().toISOString().replaceAll(':', '-')}-`));
await mkdir(out, { recursive: true });
const results = [];
for (const entry of cases) {
  try {
    const result = simulate(updateSpec(makeSpec(entry.model, entry.id), entry.values));
    await writeFile(join(out, `${entry.id}.json`), JSON.stringify(result));
    await writeFile(join(out, `${entry.id}.csv`), toCSV([result]));
    results.push({ id: entry.id, runId: result.trace.runId, status: result.verification.status,
      summary: result.trace.summary, samples: result.trace.samples.length, checks: result.verification.checks });
    console.log(entry.id, result.trace.runId, result.verification.status, result.trace.summary);
  } catch (error) {
    results.push({ id: entry.id, status: 'FAIL', message: error instanceof Error ? error.message : String(error) });
    console.error(entry.id, error);
  }
}
const status = results.every(result => result.status === 'PASS') ? 'PASS' : 'FAIL';
await writeFile(join(out, 'physics-acceptance.json'), JSON.stringify({ status, results }, null, 2));
if (status === 'FAIL') process.exitCode = 1;
