import type { Run } from '../contracts/types.ts';
import { getModel } from '../model-registry/index.ts';
import { frameAt } from '../physics-core/exports.ts';

export interface Observation {
  runId: string;
  modelId: string;
  key: string;
  label: string;
  value: number | null;
  unit: string;
  path: string;
  time?: number;
}
export interface EvidencePacket {
  question: string;
  activeRuns: { runId: string; modelId: string; validation: Run['verification']['status']; checks: number }[];
  observations: Observation[];
  comparisons: { previous: Observation; current: Observation; delta: number | null }[];
}

export function observe(run: Run, key: string, t: number): Observation {
  const model = getModel(run.spec.model.id);
  const summary = model.measurements.find(item => item.key === key);
  const identity = { runId: run.trace.runId, modelId: model.id, key };
  if (summary) return { ...identity, label: summary.label, unit: summary.unit,
    value: run.trace.summary[key], path: `trace.summary.${key}` };
  const channel = model.channels.find(item => item.key === key);
  if (!channel) throw new Error(`Unknown observable ${key} for ${model.title}.`);
  const sample = frameAt(run.trace, t);
  return { ...identity, label: channel.label, unit: channel.unit,
    value: sample?.values[key] ?? null, time: t, path: `trace.samples[].values.${key}` };
}

export function explain(packet: EvidencePacket, language: 'zh' | 'en', explanation: boolean): string {
  const zh = language === 'zh';
  const number = (value: number, unit: string) => `${Number(value.toPrecision(9))}${unit === '1' ? '' : ` ${unit}`}`;
  const visible = (reading: Observation) => reading.value === null ?
    (zh ? '当前轨迹无对应测量' : 'no measurement in this trace') : number(reading.value, reading.unit);
  const comparisons = packet.comparisons.map(({ previous, current, delta }) => {
    const values = `${visible(previous)} → ${visible(current)}`;
    const change = delta === null ? '' : ` (Δ ${number(delta, current.unit)})`;
    return `${current.label} · ${values}${change} [${previous.runId} / ${current.runId}]`;
  });
  const observed = packet.observations.map(reading =>
    `${reading.label} · ${visible(reading)} [${reading.runId}]`);
  const notes = [];
  if (explanation && packet.activeRuns.some(run => run.modelId === 'ideal_free_fall')) {
    notes.push(zh ? '在匀强重力且忽略空气阻力的条件下，加速度由重力场决定。给定相同的初始条件，质量不改变轨迹。' :
      'In uniform gravity without drag, the acceleration is set by the gravitational field. The same initial conditions give the same trajectory at different masses.');
  }
  if (explanation && packet.activeRuns.some(run => run.modelId === 'free_fall_with_restitution')) {
    notes.push(zh ? '恢复系数决定碰撞后保留多少速率。速率降低，下一段飞行达到的高度也随之降低。' :
      'Restitution determines the fraction of speed retained after impact. A smaller outgoing speed yields a lower rebound peak.');
  }
  if (explanation && packet.activeRuns.some(run => run.modelId === 'coupled_oscillator_three_spring')) {
    notes.push(zh ? '耦合弹簧在两辆车之间做功。不同频率的模态叠加会让能量在两车之间周期性转移。' :
      'The coupling spring does work on both cars. Superposed modes at different frequencies can produce periodic energy transfer.');
  }
  return [...comparisons, ...observed, ...notes].join('\n') ||
    (zh ? '已执行计划。可查看实验状态和运行编号。' : 'Plan executed. Inspect the experiment state and run IDs.');
}
