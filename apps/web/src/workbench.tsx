import { trialColor } from './palette.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Run } from '../../../packages/contracts/types.ts';
import { getModel, listModels, makeSpec, modelStatus, updateSpec, validateSpec } from '../../../packages/model-registry/index.ts';
import { BOUNCE, COUPLED, IDEAL, INCLINE, initialConfig, inputSpecs, selectLab, viewEnd, type Batch, type LabConfig } from '../../../packages/model-registry/lab.ts';
import { frameAt, toCSV } from '../../../packages/physics-core/exports.ts';
import { Calculator } from './calculator.ts';
import { executePlan } from '../../../packages/agent-runtime/executor.ts';
import { replayPlan } from '../../../packages/agent-runtime/replay.ts';
import type { ExecutionState } from '../../../packages/agent-runtime/executor.ts';
import { Assistant, type AssistantResult, type ProviderMode } from './assistant.tsx';
import { PhysicalScene } from './scene.tsx';
import { TraceChart } from './chart.tsx';
import { isPublicLab, labHome, labLink, paperExamples } from './deployment.ts';
import { isSpatialModel, SPATIAL_MODELS } from '../../../packages/model-registry/spatial.ts';

const HISTORY_KEY = 'physics-lab-runs-v1';
const noOverlay: Run[] = [];
const defaultView = { time: 0, speed: 1, playing: false };

async function requestedConfig(fallback: LabConfig): Promise<LabConfig> {
  const query = new URLSearchParams(location.search);
  const preview = query.get('preview');
  if (preview && import.meta.env.DEV) {
    const model = getModel(preview);
    const key = query.get('compare');
    const raw = query.get('value');
    const control = key && raw !== null && model.fields.some(field => field.key === key) ?
      { key, value: Number(raw), id: crypto.randomUUID() } : undefined;
    return { selected: preview, comparison: null, specs: { [preview]: makeSpec(preview) }, preview: true, control };
  }
  const experiment = query.get('experiment');
  if (!experiment && (query.get('lab') === '3d' || (isPublicLab && query.get('lab') !== 'original'))) {
    const id = query.get('model') ?? SPATIAL_MODELS[0];
    if (!isSpatialModel(id)) throw new Error('Unknown spatial experiment.');
    return selectLab(fallback, id);
  }
  if (!experiment) return fallback;
  if (!/^[a-z][a-z0-9_-]{1,79}$/.test(experiment)) throw new Error('Invalid experiment identifier.');
  const response = await fetch(`${labHome}experiments/${experiment}.json`);
  if (!response.ok) throw new Error('Experiment artifact could not be loaded.');
  const { config }: { config: LabConfig } = await response.json();
  const spec = validateSpec(config.specs[config.selected]);
  if (modelStatus(spec.model.id) !== 'validated' || spec.model.id !== config.selected) {
    throw new Error('Experiment artifact requires a validated model.');
  }
  return { ...config, preview: false };
}

type View = typeof defaultView;

function loadHistory(): Batch[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    if (Array.isArray(raw)) return raw.filter(entry => entry?.runs?.length && typeof entry.id === 'string').slice(0, 12);
  } catch { /* History is optional when storage is unavailable. */ }
  return [];
}
function saveHistory(history: Batch[]) {
  for (let count = history.length; count > 0; count--) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, count)));
      break;
    } catch { /* Retry with fewer runs if the browser's quota is reached. */ }
  }
}
const titles: Record<string, string> = {
  [IDEAL]: 'Free fall & bounce', [COUPLED]: 'Coupled oscillators',
  spatial_projectile: 'Fall & rebound', spatial_springs: 'Coupled springs',
  spherical_pendulum: 'Spherical pendulum', spatial_incline: 'Incline friction',
};
const PENDULUM = 'small_angle_pendulum';
const subtitles: Record<string, string> = {
  [IDEAL]: 'Compare an ideal drop and a rebound with identical initial conditions.',
  [BOUNCE]: 'Follow successive impacts and measure the energy lost at each contact.',
  [COUPLED]: 'Explore normal modes and watch two carts transfer mechanical energy.',
};
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 250);
}
export const format = (value: number | null, digits = 3) =>
  value === null ? '—' : Math.abs(value) > 9999 || (value !== 0 && Math.abs(value) < 10 ** -digits) ?
    value.toExponential(2) : Number(value.toFixed(digits)).toString();

const radiansPerDegree = Math.PI / 180;
const shownValue = (value: number, displayUnit?: '°') =>
  displayUnit ? Number((value / radiansPerDegree).toFixed(10)) : value;

function trialLabel(run: Run, key: string, index: number) {
  const field = getModel(run.spec.model.id).fields.find(item => item.key === key)!;
  const value = run.spec.initial[key] ?? run.spec.parameters[key];
  const unit = field.displayUnit ?? (field.unit === '1' ? '' : field.unit);
  return ['AB'[index], field.label, shownValue(value, field.displayUnit), unit].filter(part => part !== '').join(' ');
}

function Badge({ children }: { children: ReactNode }) {
  return <span className="badge"><i/>{children}</span>;
}

function Fields({ config, busy, onEdit, onRun, onPreset, onControl, issue }: {
  config: LabConfig; busy: boolean; onEdit: (model: string, key: string, value: number) => void;
  onRun: () => void; onPreset: (key: string) => void; onControl: (value: number) => void; issue: string;
}) {
  const { primary, extras, model } = inputSpecs(config);
  const incline = model.id === INCLINE;
  const [mode, setMode] = useState('single');
  const controlled = model.fields.find(field => field.key === config.control?.key);
  const activeMode = mode !== 'custom' && model.presets &&
    Object.entries(model.presets).some(([key, preset]) => {
      if (key !== mode) return false;
      try {
        return Object.entries(preset.values(primary)).every(([field, value]) =>
          Math.abs((primary.initial[field] ?? primary.parameters[field]) - value) < 1e-10);
      } catch { return false; }
    }) ? mode : 'custom';

  function field(id: string, key: string, label: string, unit: string, value: number) {
    const physicalField = model.fields.find(item => item.key === key);
    const degrees = physicalField?.displayUnit;
    const shown = shownValue(value, degrees);
    const update = (next: number) => {
      const internal = degrees ? next * radiansPerDegree : next;
      if (id === 'controlled') onControl(internal);
      else onEdit(id, key, internal);
    };
    return <div key={id + '-' + key}>
      <label className="field">
        <span>{label}</span>
        <span className="field-input">
          <input aria-label={label} data-field={key} type="number" step="any" value={Number.isFinite(shown) ? shown : ''}
            onChange={event => update(event.currentTarget.valueAsNumber)} />
          <span>{degrees ?? (unit === '1' ? '—' : unit)}</span>
        </span>
      </label>
      {incline && physicalField && <input className="parameter-range" aria-label={label + '滑杆'} type="range"
        min={shownValue(physicalField.min, degrees)} max={shownValue(physicalField.max, degrees)}
        step={degrees ? 0.1 : 0.01} value={Number.isFinite(shown) ? shown : shownValue(physicalField.default, degrees)}
        onChange={event => update(event.currentTarget.valueAsNumber)} />}
    </div>;
  }

  const byKind = (initial: boolean) => model.fields.filter(item => Boolean(item.initial) === initial).map(item =>
    field(model.id, item.key, item.label, item.unit, (initial ? primary.initial : primary.parameters)[item.key]));
  return <aside className="panel settings">
    <div className="panel-heading"><div><h2>{incline ? '实验设置' : 'Parameters'}</h2><p>{incline ? '改变参数，再从静止释放' : 'Set your initial conditions'}</p></div><span className="panel-glyph" aria-hidden="true">☷</span></div>
    <form noValidate onSubmit={event => { event.preventDefault(); onRun(); }}>
      {model.presets && <label className="preset">Release mode
        <select aria-label="Release mode" value={activeMode} onChange={event => {
          setMode(event.target.value);
          if (event.target.value !== 'custom') onPreset(event.target.value);
        }}>
          {Object.entries(model.presets).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          <option value="custom">Custom</option>
        </select>
      </label>}
      {!incline && <fieldset disabled={busy}>
        <legend>Initial state</legend>
        {byKind(true)}
      </fieldset>}
      <fieldset disabled={busy}>
        <legend>{incline ? (controlled ? '基准 A' : '斜面与表面') : extras.length ? 'Shared parameters and rebound' : 'Physical parameters'}</legend>
        {byKind(false)}
        {extras.map(item => {
          const id = config.comparison!;
          return field(id, item.key, item.label, item.unit, config.specs[id].parameters[item.key]);
        })}
      </fieldset>
      {controlled && config.control && <fieldset disabled={busy}>
        <legend>{incline ? '对照 B · 只改变这一项' : 'Controlled comparison'}</legend>
        {field('controlled', controlled.key, incline ? '对照' + controlled.label : 'Comparison ' + controlled.label.toLowerCase(),
          controlled.unit, config.control.value)}
      </fieldset>}
      {incline && <p className="parameter-note">动摩擦系数取 μₖ = 0.75 μₛ。</p>}
      <details className="solver-settings">
        <summary>{incline ? '采样设置' : 'Solver settings'}</summary>
        {field(model.id, 'duration', 'Duration', 's', primary.solver.duration)}
        {field(model.id, 'step', 'Time step', 's', primary.solver.step)}
      </details>
      {issue && <p className="form-error" role="alert">{issue}</p>}
      <button className="primary recalculate" type="submit" disabled={busy}>
        {incline ? (busy ? '计算中…' : '重新计算') : busy ? 'Calculating…' : 'Recalculate'}<span aria-hidden="true">{busy ? '◌' : '↻'}</span>
      </button>
    </form>
  </aside>;
}

function Readings({ batch, time }: { batch: Batch; time: number }) {
  const incline = batch.config.selected === INCLINE;
  return <aside className="panel readings">
    <div className="panel-heading"><div><h2>{incline ? '测量结果' : 'Measurements'}</h2><p>{incline ? '随时间更新的读数与本轮统计' : 'Live values and run results'}</p></div><span className="panel-glyph" aria-hidden="true">≋</span></div>
    {batch.runs.map((run, index) => {
      const model = getModel(run.spec.model.id);
      const sample = frameAt(run.trace, time, true)!;
      const ended = time >= run.trace.samples.at(-1)!.t && run.trace.ended === 'contact';
      const state = ended ? '到达末端' : run.trace.summary.slipTime === null ? '静止' : time === 0 ? '释放即起滑' : '滑动中';
      return <section className="reading-set" key={run.trace.runId} data-testid="readings" data-model={model.id}>
        <h3><i style={{ background: trialColor(index, batch.runs.length) }} />{incline && batch.config.control ? trialLabel(run, batch.config.control.key, index) : model.title}</h3>
        {incline ? <p className="ended-note" data-testid="motion-state">{state}</p> :
          ended && <p className="ended-note">Ended at first contact</p>}
        <dl>{run.scene.visible.map(key => {
          const channel = model.channels.find(channel => channel.key === key)!;
          return <div key={key}><dt>{channel.label}</dt><dd>{format(sample.values[key])} <span>{channel.unit}</span></dd></div>;
        })}</dl>
        <dl className="summary">{model.measurements.map(({ key, label, unit, displayUnit }) => {
          const value = run.trace.summary[key];
          const shown = value === null ? null : shownValue(value, displayUnit);
          return <div key={key} data-measurement={key}><dt>{label}</dt><dd>{incline && value === null ? '未发生' : format(shown, displayUnit ? 2 : incline ? 4 : 6)}
            <span>{value !== null && unit !== '1' ? ' ' + (displayUnit ?? unit) : ''}</span></dd></div>;
        })}</dl>
        <details className="validation">
          <summary><span aria-hidden="true">✓</span> {incline ? '独立验证' : 'Independent verification'} <strong>{run.verification.status}</strong></summary>
          <p>Run <code>{run.trace.runId}</code></p>
          <ul>{run.verification.checks.map(check =>
            <li key={check.name}>{check.name} <b>{check.status}</b>
              {check.error !== null && <small>Δ {format(check.error)} / tolerance {format(check.tolerance)}</small>}</li>)}</ul>
        </details>
      </section>;
    })}
  </aside>;
}

export function Workbench() {
  const [config, setConfig] = useState<LabConfig>(initialConfig);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [history, setHistory] = useState<Batch[]>(loadHistory);
  const [overlayId, setOverlayId] = useState('');
  const [view, setView] = useState(defaultView);
  const [busy, setBusy] = useState(true);
  const [issue, setIssue] = useState('');
  const calc = useRef<Calculator | null>(null);
  const inFlight = useRef(false);
  const initial = useRef(config);
  const parentRequest = useRef<string | null>(null);
  const liveSession = useRef<{ sessionId: string; parent: string | null } | null>(null);
  const maxTime = batch ? viewEnd(batch) : 0;

  function remember(result: Batch) {
    setHistory(previous => [result, ...previous.filter(entry => entry.id !== result.id)].slice(0, 12));
  }

  async function calculate(next: LabConfig) {
    if (inFlight.current || !calc.current) return;
    inFlight.current = true;
    setIssue('');
    setBusy(true);
    setView(old => ({ ...old, playing: false }));
    try {
      const result = await calc.current.run(next);
      setBatch(result);
      setView(old => ({ ...old, time: 0 }));
      remember(result);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  useEffect(() => {
    calc.current = new Calculator();
    void requestedConfig(initial.current).then(next => {
      setConfig(next);
      return calculate(next);
    }).catch((error: unknown) => {
      setIssue(error instanceof Error ? error.message : 'Unable to open experiment.');
      setBusy(false);
    });
    return () => calc.current?.dispose();
  }, []);
  useEffect(() => { if (history.length) saveHistory(history); }, [history]);

  useEffect(() => {
    if (!view.playing) return;
    let last = performance.now();
    let handle = 0;
    const tick = (now: number) => {
      const delta = Math.max(0, now - last) / 1000;
      last = now;
      setView(state => {
        if (!state.playing) return state;
        const time = Math.min(maxTime, state.time + delta * state.speed);
        return { ...state, time, playing: time < maxTime };
      });
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [view.playing, maxTime]);

  async function send(question: string, mode: ProviderMode, planText: string, signal?: AbortSignal, recovery?: { requestId: string; sessionId: string }): Promise<AssistantResult> {
    if (!calc.current || inFlight.current) return { outcome: 'error', explanation: 'Wait for the current calculation.' };
    const calculator = calc.current;
    inFlight.current = true;
    setBusy(true);
    try {
      if (mode === 'api') {
        if (!batch || config.preview) return { outcome: 'error', explanation: 'Open a validated experiment first.' };
        if (recovery) liveSession.current = { sessionId: recovery.sessionId, parent: null };
        liveSession.current ??= { sessionId: crypto.randomUUID(), parent: null };
        const timeout = AbortSignal.timeout(110000);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const response = await fetch(recovery ? '/api/live-llm/recover' : '/api/live-llm/execute', { signal: requestSignal,
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(recovery ?? { question, sessionId: liveSession.current.sessionId, config, currentRunId: batch.id,
            parentRequestId: liveSession.current.parent, view }) });
        const result = await response.json();
        requestSignal.throwIfAborted();
        if (!response.ok) return { outcome: result.status ?? 'error', explanation: result.error ?? 'Live LLM failed.',
          requestId: result.requestId, recovery: result.status === 'STRUCTURE' && result.requestId ?
            { requestId: result.requestId, sessionId: liveSession.current.sessionId } : undefined };
        if (result.status === 'VERIFIED' && result.state.batch) {
          setConfig(result.state.config);
          setBatch(result.state.batch);
          remember(result.state.batch);
          setView({ ...result.state.view, playing: false });
          setIssue('');
          setOverlayId('');
          liveSession.current.parent = result.requestId;
        }
        return { ...result, outcome: result.status };
      }
      let plan: unknown;
      if (mode === 'codex') plan = JSON.parse(planText);
      else if (mode === 'replay') plan = replayPlan(question, config);
      else {
        const response = await fetch('/api/assistant/plan', { signal: AbortSignal.timeout(5000) });
        const result: { error?: string; status?: string; plan?: unknown } = await response.json();
        if (!response.ok || result.status === 'NOT_RUN') return { outcome: result.status ?? 'error', explanation: result.error ?? 'Provider failed.' };
        plan = result.plan;
      }
      const result = await executePlan(plan, question, { config, batch, history, view }, next => calculator.run(next));
      if (result.outcome === 'executed') {
        setConfig(result.state.config);
        setBatch(result.state.batch);
        setHistory(result.state.history);
        setView(result.state.view);
        setIssue('');
      }
      return result;
    } catch (error) {
      if (signal?.aborted) return { outcome: 'CANCELLED', explanation: 'Live LLM request cancelled.' };
      return { outcome: 'error', explanation: error instanceof Error ? error.message : String(error) };
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function applySession(id: string, state: Omit<ExecutionState, 'history'>) {
    if (!state.batch || inFlight.current) return;
    setConfig(state.config);
    setBatch(state.batch);
    remember(state.batch);
    setView({ ...state.view, playing: false });
    setOverlayId('');
    setIssue('');
    parentRequest.current = id;
  }

  async function queueSession(question: string, sessionId: string) {
    if (!batch || config.preview) throw new Error('Open a validated experiment before submitting a request.');
    const response = await fetch('/api/codex-native/requests', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ question, sessionId, config, currentRunId: batch.id,
        parentRequestId: parentRequest.current, view }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Unable to save the request.');
    return { requestId: result.requestId as string, sessionId };
  }

  function navigate(id: string) {
    const next = selectLab(config, id, id === IDEAL ? BOUNCE : null);
    setConfig(next);
    setOverlayId('');
    void calculate(next);
  }

  function selectComparison(key: string, value: number) {
    const id = config.selected;
    const spec = config.specs[id];
    const baseline = id === INCLINE && key === 'roughness' ? updateSpec(spec, { angle: 35 * radiansPerDegree }) :
      id === INCLINE && key === 'angle' ? updateSpec(spec, { angle: 20 * radiansPerDegree }) : spec;
    const next = { ...config, comparison: null, specs: { ...config.specs, [id]: baseline },
      control: { key, value, id: crypto.randomUUID() } };
    setConfig(next);
    setOverlayId('');
    void calculate(next);
  }

  function edit(id: string, key: string, value: number) {
    setConfig(current => {
      const spec = structuredClone(current.specs[id]);
      const field = getModel(id).fields.find(item => item.key === key);
      if (key === 'duration' || key === 'step') spec.solver[key] = value;
      else (field?.initial ? spec.initial : spec.parameters)[key] = value;
      return { ...current, specs: { ...current.specs, [id]: spec } };
    });
  }

  function preset(key: string) {
    const spec = config.specs[config.selected];
    try {
      const values = getModel(config.selected).presets?.[key].values(spec);
      if (values) for (const [field, value] of Object.entries(values)) edit(config.selected, field, value);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    }
  }

  const historical = history.filter(entry => entry.id !== batch?.id &&
    entry.runs.some(run => batch?.runs.some(current => current.spec.model.id === run.spec.model.id)));
  const overlay = historical.find(entry => entry.id === overlayId)?.runs ?? noOverlay;
  const displayedModel = batch?.config.selected ?? config.selected;
  const incline = displayedModel === INCLINE;
  const spatial = isSpatialModel(config.selected);
  const studyExample = isPublicLab ? paperExamples[displayedModel] : undefined;
  const navigation = listModels()
    .filter(model => model.status === 'validated' && model.id !== BOUNCE && isSpatialModel(model.id) === spatial)
    .sort((left, right) => spatial ? SPATIAL_MODELS.findIndex(id => id === left.id) -
      SPATIAL_MODELS.findIndex(id => id === right.id) : 0);
  const controlField = batch?.config.control && getModel(displayedModel).fields
    .find(field => field.key === batch.config.control?.key);
  const title = displayedModel === IDEAL && batch?.runs.length === 1 ?
    getModel(displayedModel).title : titles[displayedModel] ?? getModel(displayedModel).title;

  return <>
    <header className="topbar">
      <div className="topbar-inner">
        <a className="brand" href={labHome} aria-label="Physics Experiment Lab home">
          <span className="logo" aria-hidden="true">✦</span><span>Physics Experiment <strong>Lab</strong></span>
        </a>
        <nav className="lab-nav" aria-label="Experiments">
          {navigation.map(({ id, title }) => <button key={id} aria-current={config.selected === id ? 'page' : undefined}
            className={config.selected === id ? 'active' : ''} disabled={busy} onClick={() => navigate(id)}>{titles[id] ?? title}</button>)}
        </nav>
        {SPATIAL_MODELS.every(id => modelStatus(id) === 'validated') &&
          <a className="lab-mode" href={labLink({ lab: spatial ? 'original' : '3d' })}>{spatial ? 'Original experiments' : '3D experiments'}</a>}
        <span className="class-id">C14 <span>·</span> Physics studio</span>
      </div>
    </header>
    <main className="main-shell" lang={incline ? 'zh-CN' : undefined}>
      <div className="page-heading">
        <div><h1>{title}</h1><p>{subtitles[displayedModel] ?? getModel(displayedModel).goals[0]}</p></div>
        {batch && <Badge>{modelStatus(displayedModel) === 'candidate' ? 'Candidate preview' : incline ? '已通过独立验证' : 'Independently verified'}</Badge>}
      </div>
      {config.selected === INCLINE && <nav className="suggestions" aria-label="斜面对照">
        <button className="plain" type="button" disabled={busy} onClick={() => selectComparison('angle', 35 * radiansPerDegree)}>角度对照</button>
        <button className="plain" type="button" disabled={busy} onClick={() => selectComparison('roughness', 0.65)}>粗糙度对照</button>
      </nav>}
      {config.selected === PENDULUM && <nav className="suggestions" aria-label="Pendulum comparisons">
        <button className="plain" type="button" disabled={busy} onClick={() => selectComparison('length', 2.25)}>Compare lengths</button>
      </nav>}
      {(config.selected === IDEAL || config.selected === BOUNCE) && !config.comparison && <nav className="suggestions" aria-label="Fall comparisons">
        <button className="plain" type="button" disabled={busy} onClick={() => navigate(IDEAL)}>Compare ideal fall and bounce</button>
      </nav>}
      <div className="workbench">
        <Fields config={config} busy={busy} onEdit={edit} onRun={() => void calculate(config)} onPreset={preset} onControl={value => setConfig(current =>
          current.control ? { ...current, control: { ...current.control, value } } : current)} issue={issue}/>
        <section className="panel simulation" aria-labelledby="simulation-title">
          <div className="panel-heading"><div><h2 id="simulation-title">{incline ? '三维实验' : '3D experiment'}</h2>
            <p>{incline ? (batch?.runs.length === 2 ? '两组共用比例和时间轴' : '从静止释放') : batch?.runs.length === 2 ? 'Shared scale and clock' : spatial ? 'Drag to orbit · Scroll to zoom' : 'Trace-driven scene'}</p></div>
            <span className="clock" aria-label="Simulation time" data-testid="clock">{view.time.toFixed(3)} s</span>
          </div>
          {batch ? <div className={`scene-grid ${batch.runs.length > 1 ? 'comparison' : ''}`}>
            {batch.runs.map((run, index) => <article className="scene-card" key={run.trace.runId}>
              <div className="scene-heading"><span><i style={{ background: trialColor(index, batch.runs.length) }}/>{incline && controlField ? trialLabel(run, controlField.key, index) : controlField ? `${controlField.label} · ${run.spec.initial[controlField.key] ??
                  run.spec.parameters[controlField.key]} ${controlField.unit}` : getModel(run.spec.model.id).title}</span>
                <small>{run.trace.ended === 'contact' && view.time >= run.trace.samples.at(-1)!.t ? (incline ? '到达末端' : 'Ended') : '3D'}</small></div>
              <PhysicalScene run={run} t={view.time} color={trialColor(index, batch.runs.length)}/>
            </article>)}
          </div> : <div className="empty-scene" role="status">{busy ? 'Calculating initial trajectories…' : 'Recalculate to load an experiment.'}</div>}
          <div className="controls">
            <div className="transport">
              <button className="primary play" disabled={!batch || maxTime === 0 || busy} onClick={() =>
                setView(old => ({ ...old, time: old.time >= maxTime ? 0 : old.time, playing: !old.playing }))}>
                <span aria-hidden="true">{view.playing ? 'Ⅱ' : '▶'}</span> {incline ? (view.playing ? '暂停' : '播放') : view.playing ? 'Pause' : 'Play'}</button>
              <button className="plain" aria-label="Reset time" disabled={!batch} onClick={() =>
                setView(old => ({ ...old, time: 0, playing: false }))}>↶ {incline ? '重置' : 'Reset'}</button>
            </div>
            <label className="speed">{incline ? '播放倍率' : 'Speed'} <select aria-label="Playback speed" value={view.speed}
              onChange={event => setView(old => ({ ...old, speed: Number(event.target.value) }))}>
              {[0.25, 0.5, 1, 1.5, 2, 4].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
            </select></label>
          </div>
          <label className="scrubber"><span>0 s</span><input aria-label="Timeline" type="range" min={0}
            max={maxTime} disabled={!batch || maxTime === 0} step="any" value={view.time}
            onChange={event => {
              const time = Number(event.currentTarget.value);
              setView(old => ({ ...old, time, playing: false }));
            }} /><span>{format(maxTime, 2)} s</span></label>
        </section>
        {batch && <Readings batch={batch} time={view.time}/>}
        {batch && <TraceChart runs={batch.runs} overlay={overlay} t={view.time}/>}
      </div>
      {batch && <section className="panel history">
        <div className="panel-heading"><div><h2>Run history</h2><p>Saved on this device · run {batch.id.slice(0, 8)}</p></div>
          <div className="exports"><button className="plain" onClick={() =>
            download(`experiment-${batch.id}.json`, JSON.stringify(batch, null, 2), 'application/json')}>↓ JSON</button>
            <button className="plain" onClick={() =>
              download(`experiment-${batch.id}.csv`, toCSV(batch.runs), 'text/csv')}>↓ CSV</button></div>
        </div>
        <label className="history-select">Overlay a previous run <select aria-label="History overlay" value={overlayId}
          onChange={event => setOverlayId(event.target.value)}>
          <option value="">None</option>
          {historical.map(run => <option key={run.id} value={run.id}>{new Date(run.createdAt).toLocaleTimeString()} · {run.id.slice(0, 8)}</option>)}
        </select></label>
      </section>}
      {isPublicLab ? studyExample && <section className="panel public-example" aria-labelledby="study-example-heading">
        <div>
          <h2 id="study-example-heading">Study example</h2>
          <p>{studyExample.description}</p>
          <p className="example-note">Saved settings from the evaluation. Your browser computes and verifies a new run.</p>
        </div>
        <a className="plain" href={labLink({ experiment: studyExample.id })}>{studyExample.label}</a>
      </section> :
        <Assistant busy={busy} send={send} modelId={config.selected} hasBounce={config.comparison === BOUNCE} queueSession={queueSession} applySession={applySession}/>}
      <footer>Physics Experiment Lab <span>Deterministic trajectories · SI units</span></footer>
    </main>
  </>;
}
