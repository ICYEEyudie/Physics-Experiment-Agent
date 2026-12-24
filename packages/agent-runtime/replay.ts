import { BOUNCE, COUPLED, IDEAL, type LabConfig } from '../model-registry/lab.ts';
import { getModel } from '../model-registry/index.ts';
import { ready, type Action, type ActionPlan } from './actions.ts';

const editable: { key: string; pattern: RegExp }[] = [
  { key: 'step', pattern: /time step|步长/ },
  { key: 'duration', pattern: /duration|时长|仿真时间/ },
  { key: 'height', pattern: /height|高度/ },
  { key: 'velocity', pattern: /initial velocity|initial speed|初速度|初始速度/ },
  { key: 'restitution', pattern: /restitution|恢复系数/ },
  { key: 'gravity', pattern: /gravity|重力加速度|重力/ },
  { key: 'kc', pattern: /coupling stiffness|耦合刚度|中间弹簧刚度/ },
  { key: 'mass', pattern: /mass|质量/ },
];
const quantityPattern = /([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s*([a-z/%°²^\d]+|厘米|毫米|千克|公斤|毫秒|分钟|米每秒|米\/秒²|米\/秒|米|克|秒|度|牛顿\/米|牛\/米)?/i;

/** Deterministic command fixtures for integration and classroom demos. */
export function replayPlan(question: string, config: LabConfig): ActionPlan {
  const q = question.trim().toLowerCase().normalize('NFKC');
  const zh = /[\u3400-\u9fff]/.test(q);
  const message = (outcome: 'clarify' | 'unsupported', en: string, cn: string): ActionPlan =>
    ({ version: '1.0', outcome, message: zh ? cn : en });
  const unsupported = () => message('unsupported',
    'This request is outside the Replay command set. Use a Codex-native plan for supported physics.',
    '这条请求超出了 Replay 演示范围。可用 Codex-native 计划操作已支持的模型。');

  const firstTime = /land|impact|contact|落地|接地/.test(q);
  if (/compare|比较|对比/.test(q) && /previous|before|history|前后|之前|历史/.test(q)) {
    return ready({ type: 'compareHistory', key: firstTime ? 'impactTime' : 'energy', target: 'primary', run: 'previous' });
  }
  if (/^(pause|暂停)$/.test(q)) return ready({ type: 'pause' });
  if (/^(play|播放)$/.test(q)) return ready({ type: 'play' });
  if (/^(run|recalculate|运行|重新计算)$/.test(q)) return ready({ type: 'run' });
  if (/playback speed|倍速/.test(q)) {
    const speed = q.match(quantityPattern);
    if (speed) return ready({ type: 'setSpeed', speed: Number(speed[1]) });
  }
  if (/seek|jump to|跳转|跳到/.test(q)) {
    const time = q.match(quantityPattern);
    if (time) return ready({ type: 'seek', quantity: { value: Number(time[1]), unit: time[2] ?? 's' } });
  }
  if (/how long|what.*time|多久|多少秒|查询.*时间/.test(q) && firstTime) {
    return ready({ type: 'query', key: 'impactTime', target: 'primary' });
  }
  const field = editable.find(item => item.pattern.test(q));
  const literal = q.match(quantityPattern);
  if (field && (/set|change|increase|decrease|double|halve|改|设|增加|增大|降低|减少|加倍|减半/.test(q))) {
    const key = field.key;
    const secondary = key === 'restitution' && config.comparison !== null;
    const target = secondary ? 'comparison' : 'primary';
    const modelId = secondary ? config.comparison! : config.selected;
    const spec = config.specs[modelId];
    const unit = spec.units[key];
    if (!unit) return unsupported();
    if (/double|halve|加倍|减半/.test(q)) return ready({
      type: 'modifyParameter', target, key, operation: 'multiply',
      quantity: { value: /halve|减半/.test(q) ? 0.5 : 2, unit: '1' },
    }, { type: 'run' });
    if (!literal) return message('clarify', 'What value and unit should I use?', '请指定数值和单位。');
    const quantity = { value: Number(literal[1]), unit: literal[2] ?? unit };
    if (key === 'step' || key === 'duration') return ready({ type: 'setSolver', key, quantity }, { type: 'run' });
    const relative = /increase.*\bby\b|decrease.*\bby\b|增加(?!到|至)|增大(?!到|至)|减少(?!到|至)|降低(?!到|至)/.test(q);
    if (relative) {
      const sign = /decrease|减少|降低/.test(q) ? -1 : 1;
      if (quantity.unit === '%') return ready({ type: 'modifyParameter', target, key, operation: 'multiply',
        quantity: { value: 1 + sign * quantity.value / 100, unit: '1' } }, { type: 'run' });
      return ready({ type: 'modifyParameter', target, key, operation: 'add',
        quantity: { ...quantity, value: sign * quantity.value } }, { type: 'run' });
    }
    return ready({ type: getModel(modelId).fields.find(item => item.key === key)?.initial ? 'setInitial' : 'setParameter',
      target, key, quantity }, { type: 'run' });
  }

  if (/explain|解释/.test(q) && !/pendulum|单摆|空气阻力|air drag/.test(q)) return ready({ type: 'explain' });
  if (/空气阻力|air drag|pendulum|单摆|量子|quantum|磁|magnet/.test(q)) return unsupported();
  const modelAction: Action | undefined = /coupled|springs|耦合|弹簧/.test(q) ? { type: 'create', modelId: COUPLED } :
    /bounce|rebound|反弹/.test(q) ? { type: 'comparison', mode: 'fall' } :
      /free fall|fall together|land together|落体|同时落地/.test(q) ? { type: 'create', modelId: IDEAL } :
        /restitution|恢复系数/.test(q) ? { type: 'create', modelId: BOUNCE } : undefined;
  if (modelAction) return ready(modelAction, { type: 'run' }, { type: 'explain' });
  if (/set|change|make|改|设/.test(q)) return message('clarify', 'Which experiment field and value do you want to change?',
    '请说明要修改的参数和数值。');
  return unsupported();
}
