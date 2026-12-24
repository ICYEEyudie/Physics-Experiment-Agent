import type { Model } from '../../model.ts';
import { flag, near, worst } from '../../../physics-core/checks.ts';

export const verify: Model['verify'] = (spec, trace) => {
  const { length, gravity, mass } = spec.parameters;
  const { angle, angularVelocity: rate } = spec.initial;
  const w = Math.sqrt(gravity / length);
  const amplitude = Math.hypot(angle, rate / w);
  const phase = Math.atan2(rate / w, angle);
  const energy = 0.5 * mass * gravity * length * amplitude ** 2;
  const period = 2 * Math.PI / w;
  const comparisons = trace.samples.map(({ t, values }) => {
    const theta = amplitude * Math.cos(w * t - phase);
    const velocity = -w * amplitude * Math.sin(w * t - phase);
    return { values, theta, velocity };
  });
  const stateError = 3e-11 + amplitude * spec.solver.duration * w * Math.min(0.025, spec.solver.step * w) ** 4 / 96;
  const firstPhase = phase + Math.PI / 2;
  const firstZero = (firstPhase - Math.PI * Math.floor((firstPhase + 1e-14) / Math.PI)) / w;
  const end = spec.solver.duration;
  const effectiveStep = Math.min(spec.solver.step, 0.025 / w);
  const availabilityBoundary = firstZero + period;
  const periodEstimate = trace.summary.period;
  const resolution = 3e-10 + effectiveStep ** 3 * w ** 2 / 5 +
    (2 * Math.PI / w) * (w * effectiveStep) ** 4 / 96;
  const measured = amplitude > 0 && end > availabilityBoundary + 1e-10 ? period :
    amplitude > 0 && Math.abs(end - availabilityBoundary) <= 1e-10 && periodEstimate !== null ? period : null;
  return [
    worst('Independent simple harmonic angle', comparisons.map(({ values, theta }) => [values.angle, theta]), stateError),
    worst('Independent angular velocity', comparisons.map(({ values, velocity }) => [values.angularVelocity, velocity]), w * stateError),
    worst('Independent angular acceleration', comparisons.map(({ values, theta }) =>
      [values.angularAcceleration, -(w ** 2) * theta]), w ** 2 * stateError),
    worst('Conserved quadratic mechanical energy', comparisons.map(({ values }) => [values.energy, energy]), energy * 2e-7 + 1e-11),
    worst('Bob horizontal coordinate', comparisons.map(({ values, theta }) => [values.bobX, length * Math.sin(theta)]), length * stateError),
    worst('Bob vertical coordinate', comparisons.map(({ values, theta }) => [values.bobY, -length * Math.cos(theta)]), length * stateError),
    worst('Bob distance from pivot', comparisons.map(({ values }) => [Math.hypot(values.bobX, values.bobY), length]), 1e-12),
    near('Measured period versus independent harmonic period', periodEstimate, measured, resolution),
    near('Sample horizon', trace.samples.at(-1)!.t, end, 1e-12),
    flag('Continuous pendulum trajectory', trace.ended === 'duration' && !trace.events.length, 'Unexpected event.'),
  ];
};
