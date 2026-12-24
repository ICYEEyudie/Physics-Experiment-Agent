import { useEffect, useState } from 'react';
import type { ActionPlan } from '../../../packages/agent-runtime/actions.ts';
import type { EvidencePacket } from '../../../packages/agent-runtime/evidence.ts';
import type { ExecutionState } from '../../../packages/agent-runtime/executor.ts';
import type { SessionExplanation } from '../../../packages/agent-runtime/codex-protocol.ts';

export interface Ticket { requestId: string; sessionId: string }
interface Result {
  question: string; status: string; explanation?: SessionExplanation; error?: string;
  plan?: ActionPlan; evidence?: EvidencePacket; state?: Omit<ExecutionState, 'history'>;
}
const storageKey = 'physics-lab-codex-session-v1';

export function openTicket(): Ticket | null {
  const url = new URLSearchParams(location.search);
  const requestId = url.get('request');
  const sessionId = url.get('session');
  if (requestId && sessionId) return { requestId, sessionId };
  try { return JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'); }
  catch { return null; }
}
export function saveTicket(ticket: Ticket) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(ticket)); }
  catch { /* The current request remains available in memory. */ }
}
const labels: Record<string, string> = {
  WAITING_FOR_CODEX: 'Waiting for Codex', READY_TO_EXECUTE: 'Ready to execute', EXECUTING: 'Executing',
  VERIFIED: 'Independently verified', EXECUTION_FAILED: 'Execution failed', CLARIFY: 'Clarification requested',
  REJECTED: 'Request declined', MODEL_GENERATION_REQUIRED: 'Requires a new model',
};

export function SessionAssistant({ ticket, busy, apply }: {
  ticket: Ticket; busy: boolean; apply: (id: string, state: Omit<ExecutionState, 'history'>) => void;
}) {
  const [record, setRecord] = useState<Result>();
  const [issue, setIssue] = useState('');
  const [applied, setApplied] = useState(false);
  const { requestId, sessionId } = ticket;
  useEffect(() => {
    let stop = false;
    let timer: number;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/codex-native/requests/' + encodeURIComponent(requestId), {
          headers: { 'X-Lab-Session': sessionId },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (stop) return;
        setRecord(data);
        setIssue('');
        if (data.explanation || ['CLARIFY', 'REJECTED', 'MODEL_GENERATION_REQUIRED'].includes(data.status)) return;
      } catch (error) {
        if (stop) return;
        setIssue(error instanceof Error ? error.message : 'Unable to read the session.');
      }
      timer = window.setTimeout(read, 1800);
    }
    void read();
    return () => { stop = true; clearTimeout(timer); controller.abort(); };
  }, [requestId, sessionId]);
  return <div className="message" aria-live="polite" data-testid="codex-session-result" data-status={record?.status ?? 'CONNECTING'}>
    <div className="message-status"><span>Codex-native Session</span><strong>{record ? labels[record.status] : 'Loading request…'}</strong></div>
    {record?.question && <p className="question">{record.question}</p>}
    <p className="message-run">Request <code>{requestId}</code></p>
    {record && ['WAITING_FOR_CODEX', 'READY_TO_EXECUTE', 'EXECUTION_FAILED', 'MODEL_GENERATION_REQUIRED'].includes(record.status) &&
      <p>Give this request ID to Codex in the project session.</p>}
    {(issue || record?.error) && <p className="form-error">{issue || record?.error}</p>}
    {record?.explanation ? <p className="answer">{record.explanation.text}</p> :
      record?.status === 'VERIFIED' && <p>Waiting for the Codex explanation.</p>}
    {record?.state && <button className="plain" disabled={busy || applied} type="button" onClick={() => {
      apply(requestId, record.state!);
      setApplied(true);
    }}>{applied ? 'Verified run loaded' : 'Load verified run'}</button>}
    {record?.evidence?.activeRuns.map(run => <p className="message-run" key={run.runId} data-evidence-run={run.runId}>
      {run.modelId} · <code>{run.runId}</code> · {run.validation}</p>)}
    {record?.plan && <details><summary>ActionPlan and evidence</summary>
      <pre>{JSON.stringify({ plan: record.plan, evidence: record.evidence, citations: record.explanation?.citations }, null, 2)}</pre>
    </details>}
  </div>;
}
