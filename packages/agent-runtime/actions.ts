import Ajv from 'ajv';
import { assertSchema } from '../contracts/schema.ts';

export interface Quantity { value: number; unit: string }
type Side = 'primary' | 'comparison';
export type Action =
  | { type: 'create' | 'selectModel'; modelId: string }
  | { type: 'comparison'; mode: 'fall' | 'off' }
  | { type: 'controlledComparison'; key: string; quantity: Quantity }
  | { type: 'setParameter' | 'setInitial'; target: Side; key: string; quantity: Quantity }
  | { type: 'modifyParameter'; target: Side; key: string; operation: 'add' | 'multiply'; quantity: Quantity }
  | { type: 'setSolver'; key: 'duration' | 'step'; quantity: Quantity }
  | { type: 'seek'; quantity: Quantity }
  | { type: 'setSpeed'; speed: number }
  | { type: 'run' | 'play' | 'pause' | 'explain' }
  | { type: 'query'; target: Side; key: string }
  | { type: 'compareHistory'; target: Side; key: string; run: 'previous' | string };

export type ActionPlan =
  | { version: '1.0'; outcome: 'ready'; actions: Action[] }
  | { version: '1.0'; outcome: 'clarify' | 'unsupported'; message: string };

const object = (properties: Record<string, object>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const key = { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,79}$' };
const quantity = object({ value: { type: 'number' }, unit: { type: 'string', minLength: 1, maxLength: 24 } });
const target = { enum: ['primary', 'comparison'] };
export const actionPlanSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  oneOf: [
    object({ version: { const: '1.0' }, outcome: { const: 'ready' },
      actions: { type: 'array', minItems: 1, maxItems: 20, items: { oneOf: [
        object({ type: { enum: ['create', 'selectModel'] }, modelId: key }),
        object({ type: { const: 'comparison' }, mode: { enum: ['fall', 'off'] } }),
        object({ type: { const: 'controlledComparison' }, key, quantity }),
        object({ type: { enum: ['setParameter', 'setInitial'] }, key, target, quantity }),
        object({ type: { const: 'modifyParameter' }, key, target, quantity, operation: { enum: ['add', 'multiply'] } }),
        object({ type: { const: 'setSolver' }, key: { enum: ['duration', 'step'] }, quantity }),
        object({ type: { const: 'seek' }, quantity }),
        object({ type: { const: 'setSpeed' }, speed: { enum: [0.25, 0.5, 1, 1.5, 2, 4] } }),
        object({ type: { enum: ['run', 'play', 'pause', 'explain'] } }),
        object({ type: { const: 'query' }, target, key }),
        object({ type: { const: 'compareHistory' }, target, key,
          run: { type: 'string', pattern: '^(previous|[a-zA-Z0-9][a-zA-Z0-9_-]{0,79})$' } }),
      ] } },
    }),
    object({ version: { const: '1.0' }, outcome: { enum: ['clarify', 'unsupported'] },
      message: { type: 'string', minLength: 1, maxLength: 500 } }),
  ],
};
const check = new Ajv({ strict: true, ownProperties: true }).compile<ActionPlan>(actionPlanSchema);
export function parsePlan(plan: unknown): ActionPlan {
  assertSchema<ActionPlan>(check, plan);
  return plan;
}
export const ready = (...actions: Action[]): ActionPlan => ({ version: '1.0', outcome: 'ready', actions });
