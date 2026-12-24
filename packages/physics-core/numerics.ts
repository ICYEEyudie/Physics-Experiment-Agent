import type { Sample } from '../contracts/types.ts';

export function timeGrid(duration: number, step: number): number[] {
  const times = [0];
  for (let i = 1; i * step < duration - 1e-12; i++) times.push(i * step);
  times.push(duration);
  return times;
}

export function rk4(state: number[], dt: number, derive: (state: number[]) => number[]): number[] {
  const shifted = (delta: number[], fraction: number) =>
    state.map((value, index) => value + dt * fraction * delta[index]);
  const a = derive(state);
  const b = derive(shifted(a, 0.5));
  const c = derive(shifted(b, 0.5));
  const d = derive(shifted(c, 1));
  return state.map((value, i) => value + dt / 6 * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
}

export function integrate(times: number[], initial: number[], maxStep: number,
  derive: (state: number[]) => number[], read: (t: number, state: number[]) => Sample): Sample[] {
  let state = initial;
  let previous = 0;
  return times.map(t => {
    const interval = t - previous;
    const count = Math.ceil(interval / maxStep);
    for (let i = 0; i < count; i++) state = rk4(state, interval / count, derive);
    previous = t;
    return read(t, state);
  });
}
