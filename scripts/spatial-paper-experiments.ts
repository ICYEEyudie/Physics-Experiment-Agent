import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { getModel, makeSpec, simulate, updateSpec, verifyTrace } from '../packages/model-registry/index.ts';
import type { Run, SimulationTrace } from '../packages/contracts/types.ts';

type Experiment = { family: string; model: string; levels: Record<string, number>; overrides: Record<string, number> };
const degrees = Math.PI / 180;
const output = process.argv[2] ?? 'evaluation/spatial/paper-supplement';
mkdirSync(output, { recursive: true });

const cases: Experiment[] = [];
function vary(family: string, model: string, levels: Record<string, number>, overrides = levels) {
  cases.push({ family, model, levels, overrides });
}

for (const restitution of [0, .2, .4, .6, .8, 1]) {
  for (const ax of [-3, -1.5, 0, 1.5, 3]) {
    vary('rebound', 'spatial_projectile', { restitution, ax }, {
      restitution, ax, height: 2.8, velocity: .6, vx: 2.2, vz: -1.4, duration: 3,
    });
  }
}
for (const kc of [1, 4, 8, 14, 22, 32]) {
  for (const m2 of [.7, 1, 1.5, 2.3, 3.3]) {
    vary('modes', 'spatial_springs', { kc, m2 }, { kc, m2, m1: 1, k1: 10, k2: 14 });
  }
}
for (const tiltDegrees of [10, 15, 20, 25, 30]) {
  const tilt = tiltDegrees * degrees;
  const length = .6;
  const gravity = 9.81;
  const conicalSpeed = Math.sin(tilt) * Math.sqrt(gravity * length / Math.cos(tilt));
  for (const speedRatio of [0, .5, .9, 1, 1.1, 1.4]) {
    vary('cone', 'spherical_pendulum', { tiltDegrees, speedRatio }, {
      tilt, length, gravity, radialSpeed: 0, azimuth: 0, tangentSpeed: conicalSpeed * speedRatio,
    });
  }
}
for (const angleDegrees of [28, 32, 36, 40, 44]) {
  for (const crossSpeed of [0, .4, .8, 1.2, 1.6, 2]) {
    vary('ramp', 'spatial_incline', { angleDegrees, crossSpeed }, {
      angle: angleDegrees * degrees, crossSpeed, roughness: .45, downSpeed: .8,
    });
  }
}

const models = [
  ['spatial_projectile', 'firstBounceHeight', 'x', 'vx', 'impactX'],
  ['spatial_springs', 'finalSpeed2', 'x2', 'vx2', 'frequencyHigh'],
  ['spherical_pendulum', 'maxTilt', 'z', 'vz', 'energyInitial'],
  ['spatial_incline', 'exitTime', 'cross', 'w', 'exitSpeed'],
] as const;
for (const [model] of models) {
  for (const step of [.005, .01, .02, .04]) vary('sampling', model, { step });
}

const traces: Run[] = [];
function observe(item: Experiment, index: number) {
  const caseId = 'paper-' + item.family + '-' + String(index + 1).padStart(3, '0');
  const spec = updateSpec({ ...makeSpec(item.model), id: caseId }, item.overrides);
  try {
    const run = simulate(spec);
    traces.push(run);
    return { caseId, status: 'PASS' as const, ...item, spec, traceId: run.trace.runId,
      summary: run.trace.summary, samples: run.trace.samples.length, checks: run.verification.checks };
  } catch (error) {
    return { caseId, status: 'FAIL' as const, ...item, spec, error: error instanceof Error ? error.message : String(error) };
  }
}

const results = cases.map(observe);
const rampSwitch = [28, 32, 36, 40, 44].map(angleDegrees => {
  let bottom = 1.2;
  let side = 1.6;
  for (const [crossSpeed, expected] of [[bottom, 0], [side, 1]]) {
    const bracket = results.find(row => row.family === 'ramp' && row.levels.angleDegrees === angleDegrees &&
      row.levels.crossSpeed === crossSpeed);
    if (bracket?.status !== 'PASS' || bracket.summary.sideExit !== expected) throw new Error('Ramp grid did not bracket a switch.');
  }
  for (let iteration = 0; iteration < 10; iteration++) {
    const crossSpeed = (bottom + side) / 2;
    const row = observe({
      family: 'ramp-boundary', model: 'spatial_incline', levels: { angleDegrees, crossSpeed, iteration },
      overrides: { angle: angleDegrees * degrees, crossSpeed, roughness: .45, downSpeed: .8 },
    }, results.length);
    results.push(row);
    if (row.status !== 'PASS') throw new Error(row.error);
    if (row.summary.sideExit === 0) bottom = crossSpeed;
    else if (row.summary.sideExit === 1) side = crossSpeed;
    else throw new Error('Ramp boundary experiment failed to reach an edge.');
  }
  return { angleDegrees, bottom, side, midpoint: (bottom + side) / 2 };
});

const integrity = models.flatMap(([model, , position, velocity, summary]) => {
  const base = traces.find(run => run.spec.model.id === model && run.spec.id.startsWith('paper-sampling'))!;
  const sample = Math.floor(base.trace.samples.length / 2);
  const changes: Record<string, (trace: SimulationTrace) => void> = {
    unchanged: () => {},
    'duplicate-time': t => { t.samples[sample].t = t.samples[sample - 1].t; },
    'position-offset': t => { t.samples[sample].values[position] += .02; },
    'velocity-offset': t => { t.samples[sample].values[velocity] += .05; },
    'summary-offset': t => {
      const value = t.summary[summary];
      if (value === null) throw new Error('Perturbation requires a scalar summary.');
      t.summary[summary] = value + .08;
    },
  };
  return Object.entries(changes).map(([caseName, change]) => {
    const trace = structuredClone(base.trace);
    change(trace);
    const report = verifyTrace(base.spec, trace);
    return { model, caseName, parentRunId: base.trace.runId, sample, status: report.status,
      failedChecks: report.checks.filter(check => check.status !== 'PASS').map(check => check.name) };
  });
});
const receipt = { settings: { samplingStepsSeconds: [.005, .01, .02, .04],
  perturbationsSI: { positionM: .02, velocityMPerS: .05, summary: .08 },
  solverVersions: Object.fromEntries(models.map(([id]) => [id, getModel(id).version])),
  samplingMetrics: Object.fromEntries(models.map(([id, metricName]) => [id, metricName])) },
  results, rampSwitch, integrity };
writeFileSync(join(output, 'results.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
writeFileSync(join(output, 'verified-traces.json.gz'), gzipSync(JSON.stringify(traces)), { flag: 'wx' });
console.log({ simulations: results.length, accepted: traces.length, integrity: integrity.length,
  corruptedRejected: integrity.filter(row => row.caseName !== 'unchanged' && row.status === 'FAIL').length,
  controlsAccepted: integrity.filter(row => row.caseName === 'unchanged' && row.status === 'PASS').length,
  failed: results.filter(row => row.status !== 'PASS').map(row => [row.caseId, 'error' in row ? row.error : undefined]) });

