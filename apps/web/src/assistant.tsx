import { useEffect, useRef, useState } from 'react';
import type { ActionPlan } from '../../../packages/agent-runtime/actions.ts';
import type { ExecutionState } from '../../../packages/agent-runtime/executor.ts';
import { openTicket, saveTicket, SessionAssistant, type Ticket } from './session-assistant.tsx';
import type { EvidencePacket } from '../../../packages/agent-runtime/evidence.ts';

export type ProviderMode = 'api' | 'session' | 'replay' | 'codex' | 'live';
export interface AssistantResult {
  outcome: string;
  requestId?: string;
  recovery?: { requestId: string; sessionId: string };
  explanation: string;
  plan?: ActionPlan;
  evidence?: EvidencePacket;
}
const providerLabels: Record<ProviderMode, string> = {
  api: 'Live LLM', session: 'Codex-native Session', live: 'Codex-native Automatic · UNAVAILABLE',
  replay: 'Mock / Replay', codex: 'Imported ActionPlan',
};

const suggestions: Record<string, string[]> = {
  spatial_projectile: ['从 2 米高处水平抛出，x 和 z 速度分别设为 3 m/s 和 −2 m/s。报告首次落地点和反弹高度。'],
  spatial_springs: ['只把耦合弹簧改为 18 N/m 做对照，报告两组高频模态频率。'],
  spherical_pendulum: ['只对比当前横向初速与 0 m/s，解释竖直轴角动量如何影响摆的轨迹。'],
  spatial_incline: ['把横向初速设为 2 m/s，运行并判断木块先经过侧边还是坡底。'], 
  ideal_free_fall: ['将高度设置为 30 米', '对比 1 kg 和 10 kg 物体的落地时间'],
  free_fall_with_restitution: ['将恢复系数改为 0.5', '解释小球反弹时的机械能损失'],
  coupled_oscillator_three_spring: ['将耦合弹簧刚度增加一倍', '比较修改前后的能量转移时间'],
  small_angle_pendulum: ['将摆长增加至原来的四倍', '对比 1 m 和 2 m 的摆长', '解释摆长如何影响周期'],
  incline_friction: ['将斜面角度调整为35度', '将静摩擦系数修改为0.65', '对比两个不同角度的木块', '解释木块为什么保持静止'],
};

export function Assistant({ busy, send, modelId, hasBounce, queueSession, applySession }: {
  busy: boolean; modelId: string; hasBounce: boolean;
  queueSession: (question: string, sessionId: string) => Promise<Ticket>;
  applySession: (id: string, state: Omit<ExecutionState, 'history'>) => void;
  send: (text: string, mode: ProviderMode, plan: string, signal?: AbortSignal, recovery?: { requestId: string; sessionId: string }) => Promise<AssistantResult>;
}) {
  const [restore] = useState(() => {
    const params = new URLSearchParams(location.search);
    const requestId = params.get('liveRequest');
    const sessionId = params.get('liveSession');
    return requestId && sessionId ? { requestId, sessionId } : undefined;
  });
  const [mode, setMode] = useState<ProviderMode>(restore ? 'api' : 'session');
  const [ticket, setTicket] = useState(openTicket);
  const [sessionError, setSessionError] = useState('');
  const [question, setQuestion] = useState('');
  const [planText, setPlanText] = useState('');
  const [turns, setTurns] = useState<{ question: string; mode: ProviderMode; result: AssistantResult }[]>([]);
  const [sending, setSending] = useState(false);
  const active = useRef<AbortController | null>(null);
  const [liveStatus, setLiveStatus] = useState('');
  useEffect(() => {
    if (mode !== 'api') return;
    const controller = new AbortController();
    void fetch('/api/live-llm/status', { signal: controller.signal }).then(response => response.json()).then(status =>
      setLiveStatus(status.status === 'CONFIGURED' ? `${status.provider} · ${status.model} · ${status.remaining} generation requests remaining` :
        status.status === 'BUDGET_EXHAUSTED' ? 'Live LLM generation budget exhausted.' : 'Live LLM is not configured.')).catch(() => {});
    return () => controller.abort();
  }, [mode, sending]);
  const conversation = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = conversation.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns]);
  const disabled = sending || busy;
  async function submit(text: string) {
    if (!text.trim() || disabled) return;
    setQuestion('');
    setSending(true);
    try {
      setSessionError('');
      if (mode === 'session') {
        const created = await queueSession(text, ticket?.sessionId ?? crypto.randomUUID());
        setTicket(created);
        saveTicket(created);
        // Keep the newest request when refreshing an older shared link.
        const url = new URL(location.href);
        url.searchParams.set('request', created.requestId);
        url.searchParams.set('session', created.sessionId);
        window.history.replaceState(null, '', url);
      } else {
        if (mode === 'api') active.current = new AbortController();
        const result = await send(text.trim(), mode, planText, active.current?.signal);
        active.current = null;
        setTurns(previous => [...previous.slice(-14), { question: text.trim(), mode, result }]);
      }
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'Unable to send the request.');
      setQuestion(text);
    } finally { active.current = null; setSending(false); }
  }
  async function recover(ticket: NonNullable<AssistantResult['recovery']>, text: string) {
    if (disabled) return;
    setSending(true);
    active.current = new AbortController();
    try {
      const result = await send(text, 'api', '', active.current.signal, ticket);
      setTurns(previous => [...previous.slice(-14), { question: text, mode: 'api', result }]);
    } finally { active.current = null; setSending(false); }
  }
  return <section className="panel assistant" aria-labelledby="assistant-title">
    <div className="panel-heading">
      <div><h2 id="assistant-title">Experiment assistant</h2><p>Ask a question or change an experiment in English or 中文.</p></div>
      <select aria-label="Assistant provider" value={mode} disabled={disabled}
        onChange={event => setMode(event.target.value as ProviderMode)}>
        {Object.entries(providerLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    <div className="assistant-body">
      <p className="assistant-mode">{mode === 'session' ? 'Send a request, then give its ID to Codex in the project session.' :
        mode === 'replay' ? 'Deterministic commands for integration and classroom replay.' :
        mode === 'codex' ? 'Paste a structured ActionPlan to test the executor.' :
        mode === 'api' ? (liveStatus || 'Checking Live LLM configuration…') :
          'Automatic inference is unavailable in this environment.'}</p>
      {(mode === 'session' || mode === 'api') && <div className="suggestions" aria-label="Questions for the current model">
        {[...(suggestions[modelId] ?? []), ...(hasBounce ? ['Set restitution to 50%'] : [])].map(text =>
          <button key={text} className="plain" type="button" disabled={disabled} onClick={() => setQuestion(text)}>{text}</button>)}
      </div>}
      <form onSubmit={event => { event.preventDefault(); void submit(question); }}>
        {mode === 'codex' && <label className="plan-label">ActionPlan JSON
          <textarea aria-label="ActionPlan JSON" rows={4} value={planText} onChange={event => setPlanText(event.target.value)}
            placeholder={'{ "version": "1.0", "outcome": "ready", "actions": […] }'} required />
        </label>}
        <div className="assistant-form">
          <input aria-label="Student question" disabled={disabled} value={question} maxLength={1200}
            onChange={event => setQuestion(event.target.value)} placeholder="Ask about the current experiment…" required />
          <button className="primary" type="submit" disabled={disabled || !question.trim()}>
            {sending ? 'Running…' : 'Send'}</button>
          {sending && mode === 'api' && <button className="plain" type="button" onClick={() => active.current?.abort()}>Cancel</button>}
        </div>
      </form>
      {sending && mode === 'api' && <p className="assistant-mode" role="status">Planning, verifying and writing the explanation…</p>}
      {mode === 'api' && restore && !turns.some(turn => turn.result.requestId === restore.requestId) &&
        <button type="button" className="plain" disabled={disabled} onClick={() => void recover(restore, 'Resume Live LLM request')}>
          Resume Live LLM request</button>}
      {sessionError && <p className="form-error" role="alert">{sessionError}</p>}
      {mode === 'session' && ticket && <SessionAssistant key={ticket.requestId} ticket={ticket} busy={busy} apply={applySession}/>}
      {turns.length > 0 && <ol ref={conversation} className="conversation" aria-label="Assistant conversation" aria-live="polite">
        {turns.map((turn, i) => <li className="message" key={i} data-testid="assistant-turn" data-outcome={turn.result.outcome}>
          <p className="question">{turn.question}</p>
          <div className="message-status"><span>{providerLabels[turn.mode]}</span>
            <strong>{turn.result.outcome === 'NOT_RUN' ? 'NOT_RUN' : turn.result.outcome}</strong></div>
          {turn.result.requestId && <p className="message-run" data-testid="live-request-id">{turn.result.requestId}</p>}
          <p className="answer">{turn.result.explanation}</p>
          {turn.result.recovery && <button type="button" className="plain" disabled={disabled ||
            turns.some(item => item.result.requestId === turn.result.requestId && item.result.outcome === 'VERIFIED')}
            onClick={() => void recover(turn.result.recovery!, turn.question)}>Retry saved plan</button>}
          {turn.result.evidence?.activeRuns.map(run => <p className="message-run" key={run.runId} data-evidence-run={run.runId}>
            {run.modelId} · <code>{run.runId}</code> · {run.validation}</p>)}
          {turn.result.plan && <details><summary>ActionPlan and evidence</summary>
            <pre>{JSON.stringify({ plan: turn.result.plan, evidence: turn.result.evidence }, null, 2)}</pre></details>}
        </li>)}
      </ol>}
    </div>
  </section>;
}
