import { useEffect, useMemo, useRef, useState } from 'react';
import type { Run } from '../../../packages/contracts/types.ts';
import { getModel } from '../../../packages/model-registry/index.ts';
import { INCLINE } from '../../../packages/model-registry/lab.ts';

import { crimson, graphite, curveColors, trialColor } from './palette.ts';
const names = (run: Run) => getModel(run.spec.model.id);
type Point = [number, number];
type Series = { label: string; color: string; points: Point[]; dashed: boolean; key: string; unit: string };

function seriesFor(runs: Run[], group: string, dashed: boolean): Series[] {
  let colorIndex = 0;
  return runs.flatMap((run, index) => names(run).channels.filter(channel => channel.group === group).map(channel => {
    const samples = run.trace.samples;
    const stride = Math.max(1, Math.ceil(samples.length / 520));
    const events = new Map(run.trace.events.map(event => [event.t, event]));
    const points: Point[] = [];
    for (const [i, sample] of samples.entries()) {
      const event = events.get(sample.t);
      if (i % stride !== 0 && i !== samples.length - 1 && !event) continue;
      if (event?.kind === 'impact' && run.trace.ended !== 'contact') {
        const before = channel.key === 'velocity' ? event.values.incoming :
          channel.key === 'energy' ? event.values.beforeEnergy : undefined;
        if (before !== undefined) points.push([sample.t, before]);
      }
      points.push([sample.t, sample.values[channel.key]]);
    }
    let color = curveColors[colorIndex++ % curveColors.length];
    if (runs.length > 1 && names(run).channels.filter(entry => entry.group === group).length === 1) {
      color = trialColor(index, runs.length);
    } else if (runs.length === 1 && run.scene.reference.kind === 'track' && group === 'Energy') {
      color = channel.key === 'energy' ? '#929292' : channel.key === 'energy1' ? crimson : graphite;
    }
    return {
      label: runs.length > 1 ? `${runs.every(other => other.spec.model.id === run.spec.model.id) ?
        (run.spec.model.id === INCLINE ? 'AB'[runs.indexOf(run)] : `Trial ${runs.indexOf(run) + 1}`) : names(run).title} · ${channel.label}` : channel.label,
      key: `${run.trace.runId}/${channel.key}`, points, color, dashed, unit: channel.unit,
    };
  }));
}

export function TraceChart({ runs, overlay, t }: { runs: Run[]; overlay: Run[]; t: number }) {
  const incline = runs[0].spec.model.id === INCLINE;
  const [group, setGroup] = useState('Position');
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = host.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(270, el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const groups = [...new Set(runs.flatMap((run, index) => names(run).channels.map(channel => channel.group)))];
  const activeGroup = groups.includes(group) ? group : groups[0];
  const series = useMemo(() => [
    ...seriesFor(runs, activeGroup, false),
    ...seriesFor(overlay.filter(run => runs.some(current => current.spec.model.id === run.spec.model.id)), activeGroup, true),
  ], [runs, overlay, activeGroup]);
  const right = width - 17;
  const left = 51;
  const bottom = 170;
  const top = 19;
  let end = 0.05;
  let min = 0;
  let max = 0;
  for (const line of series) for (const [time, value] of line.points) {
    end = Math.max(end, time);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (max === min) max += 1;
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top);
  const x = (time: number) => left + time / end * (right - left);
  const unit = series[0]?.unit ?? '';
  const fmt = (value: number) => Math.abs(value) > 0 && Math.abs(value) < 0.01 ? value.toExponential(1) : Number(value.toFixed(2));
  return <section className="panel chart-panel" aria-labelledby="curves-title">
    <div className="panel-heading chart-heading">
      <div><h2 id="curves-title">{incline ? '运动曲线' : 'Trajectory curves'}</h2><p>{incline ? '横轴为释放后的时间，单位秒' : 'Sampled solver output · time in seconds'}</p></div>
      <div className="segmented chart-tabs" aria-label="Curve group">{groups.map(name =>
        <button key={name} className={name === activeGroup ? 'selected' : ''} aria-pressed={name === activeGroup}
          onClick={() => setGroup(name)}>{name}</button>)}</div>
    </div>
    <div className="chart" ref={host}>
      <svg viewBox={`0 0 ${width} 201`} data-testid="trace-chart" role="img" aria-label={`${activeGroup} over time, ${unit}`}>
        {[0, 1, 2, 3, 4].map(mark => {
          const value = min + (max - min) * mark / 4;
          return <g key={mark}><line x1={left} x2={right} y1={y(value)} y2={y(value)} className="chart-grid"/>
            <text x={left - 8} y={y(value) + 4} textAnchor="end">{fmt(value)}</text></g>;
        })}
        {[0, 1, 2, 3, 4].map(mark => {
          const time = mark / 4 * end;
          return <g key={mark}><line x1={x(time)} x2={x(time)} y1={top} y2={bottom} className="chart-grid"/>
            <text x={x(time)} y={bottom + 19} textAnchor={mark === 4 ? 'end' : 'middle'}>{fmt(time)} s</text></g>;
        })}
        <text x={left} y={12}>{unit}</text>
        {series.map(({ key, points, color, dashed }) => points.length === 1 ?
          <circle key={key} cx={x(points[0][0])} cy={y(points[0][1])} r={3.5} fill={color} data-series={key} /> :
          <polyline key={key} points={points.map(([time, value]) => `${x(time).toFixed(2)},${y(value).toFixed(2)}`).join(' ')}
            stroke={color} strokeWidth="2.25" vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round"
            strokeOpacity={dashed ? 0.68 : 1} strokeDasharray={dashed ? '5 4' : undefined} data-series={key} />)}
        <line x1={x(Math.min(t, end))} x2={x(Math.min(t, end))} y1={top} y2={bottom} className="playhead-line"/>
      </svg>
    </div>
    <div className="legend">{series.map(item => <span key={item.key}>
      <i className={item.dashed ? 'dashed' : ''} style={{ borderColor: item.color }}/>{item.label}{item.dashed ? (incline ? '（历史）' : ' (history)') : ''}
    </span>)}</div>
  </section>;
}
