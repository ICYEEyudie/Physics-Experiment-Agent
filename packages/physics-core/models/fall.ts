import type { ExperimentSpec, PhysicsEvent, Sample, SceneSpec, SimulationTrace } from '../../contracts/types.ts';
import { bind, type Model } from '../../model-registry/model.ts';
import { timeGrid } from '../numerics.ts';
import { verifyFall } from './fall-reference.ts';

const idealId = 'ideal_free_fall';
const bounceId = 'free_fall_with_restitution';

function impactDelay(height: number, velocity: number, g: number): number {
  const speed = Math.sqrt(velocity ** 2 + 2 * g * height);
  if (velocity < 0) return 2 * height / (speed - velocity);
  return (velocity + speed) / g;
}

interface Flight { t: number; y: number; v: number; resting: boolean }

function solveGravity(spec: ExperimentSpec, restitution?: number): ReturnType<Model['solve']> {
  const { mass, gravity: g, sleepSpeed } = spec.parameters;
  const { height, velocity } = spec.initial;
  const { duration, step } = spec.solver;
  const events: PhysicsEvent[] = [];
  const flights: Flight[] = [{ t: 0, y: height, v: velocity, resting: false }];
  const extra: number[] = [];
  let end = duration;
  let ended: SimulationTrace['ended'] = 'duration';
  let firstBounceHeight: number | null = null;
  for (;;) {
    const flight = flights.at(-1)!;
    const delay = impactDelay(flight.y, flight.v, g);
    const impact = flight.t + delay;
    if (impact > duration) break;
    if (events.length >= 12000 || (delay > 0 && impact === flight.t)) {
      throw new Error('Collision resolution limit. Increase flight height or shorten simulation duration.');
    }
    const incoming = flight.v - g * delay;
    const natural = restitution === undefined ? 0 : Math.abs(incoming) * restitution;
    const resting = natural === 0 || (restitution !== 1 && natural < sleepSpeed);
    const outgoing = resting ? 0 : natural;
    const beforeEnergy = 0.5 * mass * incoming ** 2;
    const physicalAfter = 0.5 * mass * natural ** 2;
    const afterEnergy = 0.5 * mass * outgoing ** 2;
    events.push({ kind: 'impact', t: impact, values: {
      incoming, outgoing, beforeEnergy, afterEnergy,
      restitutionLoss: beforeEnergy - physicalAfter,
      cutoffLoss: physicalAfter - afterEnergy,
    } });
    extra.push(impact);

    if (restitution === undefined) {
      end = impact;
      ended = 'contact';
      break;
    }
    flights.push({ t: impact, y: 0, v: outgoing, resting });
    const apex = impact + outgoing / g;
    if (apex <= duration) {
      extra.push(apex);
      if (events.length === 1) firstBounceHeight = outgoing ** 2 / (2 * g);
    }
    if (resting || impact === duration) break;
  }

  const times = [...new Set([...(end > 0 ? timeGrid(end, step) : [0]), ...extra])].sort((a, b) => a - b);
  let index = 0;
  const samples = times.map((t): Sample => {
    while (index + 1 < flights.length && flights[index + 1].t <= t) index++;
    const flight = flights[index];
    const delta = t - flight.t;
    const speed = flight.resting ? 0 : flight.v - g * delta;
    const y = ended === 'contact' && t === end ? 0 : Math.max(0, flight.y + delta * (flight.v - g * delta / 2));
    return { t, values: { height: y, velocity: speed, acceleration: flight.resting ? 0 : -g,
      energy: mass * (speed ** 2 / 2 + g * y) } };
  });
  const summary = { impactTime: events[0]?.t ?? null };
  return { samples, events, ended, summary: restitution === undefined ? summary : {
    ...summary, firstBounceHeight, impactCount: events.length,
    cutoffLoss: events.reduce((total, event) => total + event.values.cutoffLoss, 0),
    energyLoss: events.reduce((total, event) => total + event.values.restitutionLoss + event.values.cutoffLoss, 0),
  } };
}

function fallScene(spec: ExperimentSpec, trace: SimulationTrace, compare?: SimulationTrace): SceneSpec {
  let extent = Math.max(2, spec.initial.height);
  for (const current of compare ? [trace, compare] : [trace]) {
    for (const sample of current.samples) extent = Math.max(extent, sample.values.height);
  }
  const max = extent * 1.2;
  const radius = max * 0.038;
  return {
    axes: 'right-handed-y-up', metersToWorld: 1, reference: { kind: 'height', max },
    camera: { target: [0, max * 0.46, 0], position: [max * 0.8, max * 0.60, max * 1.55], span: max * 1.13 },
    objects: [{ id: 'ball', label: 'Ball', color: spec.model.id === idealId ? '#df734f' : '#238779',
      position: bind([0, radius, 0], 'height', [0, 1, 0]),
      geometry: { type: 'sphere', size: [radius, radius, radius] } }],
    visible: ['height', 'velocity', 'energy'],
  };
}

const common: Omit<Model, 'id' | 'title' | 'solve' | 'verify'> = {
  version: '1.0.0',
  physics: ['uniform gravity', 'kinematics', 'mechanical energy'],
  equations: ['dy/dt = v', 'dv/dt = -g', 'E = m(v²/2 + gy)'],
  fields: [
    { key: 'height', label: 'Initial height', unit: 'm', min: 0, max: 100, default: 20, initial: true },
    { key: 'velocity', label: 'Initial velocity', unit: 'm/s', min: -35, max: 35, default: 0, initial: true },
    { key: 'mass', label: 'Mass', unit: 'kg', min: 0.01, max: 100, default: 1 },
    { key: 'gravity', label: 'Gravity', unit: 'm/s²', min: 0.1, max: 40, default: 9.81 },
  ],
  assumptions: ['Uniform vertical gravity', 'No air drag', 'Height measures clearance beneath the ball'],
  boundary: ['Rigid horizontal ground at zero height'],
  limits: ['One vertical degree of freedom', 'Constant, uniform gravity'],
  goals: ['Relate the trajectory and energy to the initial conditions'],
  channels: [
    { key: 'height', label: 'Height', unit: 'm', group: 'Position' },
    { key: 'velocity', label: 'Velocity', unit: 'm/s', group: 'Velocity' },
    { key: 'acceleration', label: 'Acceleration', unit: 'm/s²', group: 'Acceleration' },
    { key: 'energy', label: 'Mechanical energy', unit: 'J', group: 'Energy' },
  ],
  measurements: [{ key: 'impactTime', label: 'First contact', unit: 's' }],
  defaults: { duration: 9, step: 0.01 },
  scene: fallScene,
};

export const idealFall: Model = {
  ...common, id: idealId, title: 'Ideal free fall',
  boundary: [...common.boundary, 'Terminate at first contact'],
  solve: spec => solveGravity(spec),
  verify: (spec, trace) => verifyFall(spec, trace, false),
};

export const restitutionFall: Model = {
  ...common, id: bounceId, title: 'Fall with restitution',
  physics: [...common.physics, 'impact restitution'],
  equations: [...common.equations, 'v⁺ = −ev⁻', 'ΔE_collision = ½m(1−e²)(v⁻)²'],
  fields: [...common.fields,
    { key: 'restitution', label: 'Restitution', unit: '1', min: 0, max: 1, default: 0.8 },
    { key: 'sleepSpeed', label: 'Rest threshold', unit: 'm/s', min: 0.001, max: 0.5, default: 0.05 },
  ],
  boundary: [...common.boundary, 'Dissipative flights settle below the outgoing speed threshold'],
  limits: [...common.limits, 'Instantaneous, vertical contacts', 'At most 12,000 resolved collisions per run'],
  measurements: [...common.measurements,
    { key: 'firstBounceHeight', label: 'First rebound peak', unit: 'm' },
    { key: 'impactCount', label: 'Contact count', unit: '1' },
    { key: 'energyLoss', label: 'Energy lost', unit: 'J' },
    { key: 'cutoffLoss', label: 'Energy lost at rest cutoff', unit: 'J' },
  ],
  solve: spec => solveGravity(spec, spec.parameters.restitution),
  verify: (spec, trace) => verifyFall(spec, trace, true),
};
