import type { SimulationTrace, ValidationCheck, ValidationReport } from '../contracts/types.ts';

export function near(name: string, actual: number | null, reference: number | null,
  tolerance: number, reason = ''): ValidationCheck {
  const error = actual === null || reference === null ? null : Math.abs(actual - reference);
  const status = error === null ? (actual === reference ? 'PASS' : 'FAIL') :
    (Number.isFinite(error) && error <= tolerance ? 'PASS' : 'FAIL');
  return { name, actual: Number.isFinite(actual) ? actual : null, reference: Number.isFinite(reference) ? reference : null,
    error: Number.isFinite(error) ? error : null, tolerance, status,
    reason: status === 'PASS' ? '' : reason || 'Computed value differs from independent reference.' };
}

export function flag(name: string, passed: boolean, reason: string): ValidationCheck {
  return near(name, Number(passed), 1, 0, reason);
}

export function worst(name: string, pairs: Iterable<readonly [number, number]>, tolerance: number): ValidationCheck {
  let worstPair: readonly [number, number] = [0, 0];
  for (const pair of pairs) {
    const error = Math.abs(pair[0] - pair[1]);
    if (!Number.isFinite(error)) return near(name, pair[0], pair[1], tolerance);
    if (error > Math.abs(worstPair[0] - worstPair[1])) worstPair = pair;
  }
  return near(name, worstPair[0], worstPair[1], tolerance);
}

export function report(trace: SimulationTrace, checks: ValidationCheck[]): ValidationReport {
  return { runId: trace.runId, checks,
    status: checks.some(check => check.status === 'FAIL') ? 'FAIL' :
      checks.some(check => check.status === 'NOT_RUN') ? 'NOT_RUN' : 'PASS' };
}
