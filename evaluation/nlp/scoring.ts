export const commonMetrics = ['modelSelection', 'parameterUnderstanding', 'physicalExplanation', 'multiturn',
  'illegalRejection', 'intent', 'unitConversion', 'comparison', 'ambiguity', 'unsupported'] as const;
export const toolMetrics = ['actionPlanValidity', 'toolExecutionSuccess', 'traceEvidenceSupport'] as const;
type Metric = typeof commonMetrics[number] | typeof toolMetrics[number];
export type Method = 'A' | 'B' | 'C';
export interface Numeric {
  key: string; unit: string; expected: number; actual: number | null; absoluteTolerance: number; relativeTolerance: number;
}
export interface EvaluationRow {
  itemId: string; method: Method; split: 'development' | 'held-out'; source: 'codex-session' | 'codex-automatic' | 'live-llm' | 'replay';
  inputHash: string; raw: string | null;
  model: string; platformModelId: string | null; configurationHash: string | null; sessionId: string | null;
  isolationConfirmed: boolean; language: 'en' | 'zh'; taskTags: string[];
  rubric: Partial<Record<Metric, boolean | null>>;
  prediction: Numeric[]; timings: { generationMs: number | null; executionMs: number | null };
}
const rate = (values: boolean[]) => values.length ?
  { correct: values.filter(Boolean).length, total: values.length, rate: values.filter(Boolean).length / values.length } : null;
const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const timing = (values: (number | null)[]) => {
  const observed = values.filter((value): value is number => value !== null);
  return { count: observed.length, eligible: values.length, meanMs: mean(observed) };
};

function summarize(rows: EvaluationRow[], method: Method) {
  const metrics = [...commonMetrics, ...toolMetrics];
  const rubric = Object.fromEntries(metrics.map(key => [key, method === 'A' && toolMetrics.some(metric => metric === key) ?
    null : rate(rows.flatMap(row => typeof row.rubric[key] === 'boolean' ? [row.rubric[key]] : []))]));
  const readings = rows.flatMap(row => row.prediction);
  const within = (item: Numeric) => item.actual !== null &&
    Math.abs(item.actual - item.expected) <= Math.max(item.absoluteTolerance, item.relativeTolerance * Math.abs(item.expected));
  const numerical = Object.fromEntries([...new Set(readings.map(item => item.unit))].map(unit => {
    const eligible = readings.filter(item => item.unit === unit);
    const matched = eligible.filter((item): item is Numeric & { actual: number } => item.actual !== null);
    const relative = matched.filter(item => item.expected !== 0);
    return [unit, { matched: matched.length, eligible: eligible.length, relativeCount: relative.length,
      withinTolerance: rate(eligible.map(within)),
      meanAbsoluteError: mean(matched.map(item => Math.abs(item.actual - item.expected))),
      meanRelativeError: mean(relative.map(item => Math.abs((item.actual - item.expected) / item.expected))) }];
  }));
  const commonTask = rate(rows.flatMap(row => {
    const checks = commonMetrics.flatMap(key => typeof row.rubric[key] === 'boolean' ? [row.rubric[key]] : []);
    checks.push(...row.prediction.map(within));
    return checks.length ? [checks.every(Boolean)] : [];
  }));
  return { count: rows.length, commonTask, rubric, numerical, generation: timing(rows.map(row => row.timings.generationMs)),
    execution: method === 'A' ? null : timing(rows.map(row => row.timings.executionMs)) };
}

export function score(records: EvaluationRow[], split: EvaluationRow['split']) {
  if (split !== 'development' && split !== 'held-out') throw new Error('Select a valid evaluation split.');
  const keys = new Set<string>();
  for (const row of records) {
    if (!['A', 'B', 'C'].includes(row.method) || !['development', 'held-out'].includes(row.split) ||
        !['codex-session', 'codex-automatic', 'live-llm', 'replay'].includes(row.source) ||
        !['zh', 'en'].includes(row.language) || !row.itemId || !row.model || !row.inputHash ||
        (row.raw !== null && typeof row.raw !== 'string') ||
        row.prediction.some(item => !item.key || !item.unit || !Number.isFinite(item.expected) ||
          (item.actual !== null && !Number.isFinite(item.actual)) ||
          [item.absoluteTolerance, item.relativeTolerance].some(value => !Number.isFinite(value) || value < 0)) ||
        Object.values(row.timings).some(value => value !== null && (!Number.isFinite(value) || value < 0)) ||
        Object.values(row.rubric).some(value => value !== null && typeof value !== 'boolean')) {
      throw new Error('Invalid graded record.');
    }
    if (row.source === 'replay') continue;
    const key = JSON.stringify([row.split, row.itemId, row.method]);
    if (keys.has(key)) throw new Error('Duplicate graded task for this method and split.');
    keys.add(key);
  }
  const eligible = records.filter(row => row.split === split && row.source !== 'replay');
  const methods = Object.fromEntries((['A', 'B', 'C'] as const).map(method => {
    const rows = eligible.filter(row => row.method === method);
    const groups = [...new Set(rows.flatMap(row => [row.language, ...row.taskTags]))];
    return [method, { ...summarize(rows, method),
      groups: Object.fromEntries(groups.map(group => [group, summarize(rows.filter(row =>
        row.language === group || row.taskTags.includes(group)), method)])) }];
  }));
  const a = eligible.filter(row => row.method === 'A');
  const b = new Map(eligible.filter(row => row.method === 'B').map(row => [row.itemId, row]));
  const pairs = a.flatMap(row => {
    const other = b.get(row.itemId);
    if (!other) return [];
    const limits = [];
    if (row.inputHash !== other.inputHash || row.language !== other.language) limits.push('Input mismatch');
    if (!row.sessionId || !other.sessionId || row.sessionId === other.sessionId ||
      !row.isolationConfirmed || !other.isolationConfirmed) limits.push('Isolation unconfirmed');
    if (!row.platformModelId || row.platformModelId !== other.platformModelId ||
      !row.configurationHash || row.configurationHash !== other.configurationHash) limits.push('Model/configuration match unconfirmed');
    return [{ itemId: row.itemId, strictlyMatched: limits.length === 0, limits }];
  });
  const matchedIds = new Set(pairs.filter(pair => pair.strictlyMatched).map(pair => pair.itemId));
  return { split, status: eligible.length ? 'SCORED' : 'NOT_RUN',
    excludedReplay: records.filter(row => row.split === split && row.source === 'replay').length, methods, pairs,
    matchedCommon: { A: summarize(a.filter(row => matchedIds.has(row.itemId)), 'A').commonTask,
      B: summarize([...b.values()].filter(row => matchedIds.has(row.itemId)), 'B').commonTask } };
}
