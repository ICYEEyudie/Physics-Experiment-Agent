import { getModel, makeSpec, updateSpec } from '../model-registry/index.ts';
import { BOUNCE, IDEAL, selectLab, viewEnd, type Batch, type LabConfig } from '../model-registry/lab.ts';
import { parsePlan } from './actions.ts';
import { convert } from './units.ts';
import { explain, observe, type EvidencePacket } from './evidence.ts';

export interface View { time: number; speed: number; playing: boolean }
export interface ExecutionState { config: LabConfig; batch: Batch | null; history: Batch[]; view: View }
type Calculate = (config: LabConfig) => Batch | Promise<Batch>;

export async function executePlan(raw: unknown, question: string, state: ExecutionState, calculate: Calculate) {
  const plan = parsePlan(raw);
  const language = /[\u3400-\u9fff]/.test(question) ? 'zh' : 'en';
  const evidence: EvidencePacket = { question, activeRuns: [], observations: [], comparisons: [] };
  if (plan.outcome !== 'ready') return { outcome: plan.outcome, state, explanation: plan.message, plan, evidence };

  let { config, batch, history } = state;
  let view = { ...state.view };
  let dirty = false;
  let shouldExplain = false;
  function performed(): Batch {
    if (dirty || !batch) throw new Error('Run the configured experiment before using its results.');
    return batch;
  }

  for (const action of plan.actions) {
    switch (action.type) {
      case 'create':
      case 'selectModel': {
        config = selectLab(config, action.modelId);
        if (action.type === 'create') {
          config = { ...config, specs: { ...config.specs, [action.modelId]: makeSpec(action.modelId, question) } };
        }
        dirty = true;
        break;
      }
      case 'comparison':
        config = action.mode === 'fall' ? selectLab(config, IDEAL, BOUNCE) : { ...config, comparison: null, control: undefined };
        dirty = true;
        break;
      case 'controlledComparison': {
        const spec = config.specs[config.selected];
        const field = getModel(config.selected).fields.find(item => item.key === action.key);
        if (!field) throw new Error(`Unknown controlled field: ${action.key}.`);
        const value = convert(action.quantity, field.unit);
        updateSpec(spec, { [field.key]: value });
        config = { ...config, comparison: null, control: { key: field.key, value, id: crypto.randomUUID() } };
        dirty = true;
        break;
      }
      case 'setParameter':
      case 'setInitial':
      case 'modifyParameter': {
        const id = action.target === 'primary' ? config.selected : config.comparison;
        if (!id) throw new Error('There is no comparison experiment.');
        const spec = config.specs[id];
        const field = getModel(id).fields.find(field => field.key === action.key);
        if (!field || (action.type === 'setInitial' && !field.initial) ||
          (action.type === 'setParameter' && field.initial)) throw new Error(`Unknown field for this action: ${action.key}.`);
        if (action.target === 'comparison' && getModel(config.selected).fields.some(shared => shared.key === action.key)) {
          throw new Error('Edit the primary experiment to change a shared parameter.');
        }
        const existing = (field.initial ? spec.initial : spec.parameters)[field.key];
        const value = action.type !== 'modifyParameter' ? convert(action.quantity, field.unit) :
          action.operation === 'add' ? existing + convert(action.quantity, field.unit) :
            existing * convert(action.quantity, '1');
        config = { ...config, specs: { ...config.specs, [id]: updateSpec(spec, { [action.key]: value }) } };
        dirty = true;
        break;
      }
      case 'setSolver': {
        const id = config.selected;
        config = { ...config, specs: { ...config.specs,
          [id]: updateSpec(config.specs[id], { [action.key]: convert(action.quantity, 's') }) } };
        dirty = true;
        break;
      }
      case 'run':
        batch = await calculate(config);
        history = [batch, ...history.filter(previous => previous.id !== batch!.id)].slice(0, 12);
        view = { ...view, time: 0, playing: false };
        dirty = false;
        break;
      case 'play': {
        const end = viewEnd(performed());
        view = { ...view, playing: end > 0, time: view.time >= end ? 0 : view.time };
        break;
      }
      case 'pause':
        view = { ...view, playing: false };
        break;
      case 'setSpeed':
        view = { ...view, speed: action.speed };
        break;
      case 'seek': {
        const at = convert(action.quantity, 's');
        if (at < 0 || at > viewEnd(performed())) throw new Error('Requested time is outside the current timeline.');
        view = { ...view, time: at, playing: false };
        break;
      }
      case 'query':
      case 'compareHistory': {
        const active = performed();
        const run = active.runs[action.target === 'primary' ? 0 : 1];
        if (!run) throw new Error('There is no comparison run.');
        const current = observe(run, action.key, view.time);
        if (action.type === 'query') {
          evidence.observations.push(current);
          break;
        }
        const earlier = history.filter(entry => entry.id !== active.id);
        const side = action.target === 'primary' ? 0 : 1;
        const prior = action.run === 'previous' ?
          earlier.map(entry => entry.runs[side]).find(previous => previous?.spec.model.id === run.spec.model.id) :
          earlier.flatMap(entry => entry.runs).find(previous =>
            previous.spec.model.id === run.spec.model.id && previous.trace.runId === action.run);
        if (!prior) throw new Error('A matching previous run is unavailable.');
        const previous = observe(prior, action.key, view.time);
        evidence.comparisons.push({ previous, current,
          delta: previous.value === null || current.value === null ? null : current.value - previous.value });
        break;
      }
      case 'explain':
        shouldExplain = true;
        for (const run of performed().runs) {
          for (const key of run.spec.measurements) evidence.observations.push(observe(run, key, view.time));
        }
        break;
    }
  }
  if (dirty) throw new Error('An ActionPlan that changes the experiment must finish with a run.');
  evidence.activeRuns = batch?.runs.map(run => ({ runId: run.trace.runId, modelId: run.spec.model.id,
    validation: run.verification.status, checks: run.verification.checks.length })) ?? [];
  return { outcome: 'executed' as const, state: { config, batch, history, view }, plan,
    explanation: explain(evidence, language, shouldExplain), evidence };
}
