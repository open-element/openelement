/**
 * Shared root-binding plan for compact template-mounted components.
 *
 * The mount and claim bodies of one component share one module-level binding
 * installer instead of emitting the refresh closures, subscriptions and
 * listeners twice. The mount template pass creates the plan (and the binder
 * function); the claim walk only records its target variables.
 */
import type {
  FunctionModelAttribute,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';

export const SHARED_BIND_TARGETS = '__oe_bt';

export interface SharedTextTargets {
  readonly slot: number;
  readonly end: number;
}

export interface SharedBindingPlan {
  readonly name: string;
  lines: string[];
  readonly targetCount: number;
  readonly elementSlots: Map<FunctionModelNode, number>;
  readonly attributeSlots: Map<FunctionModelAttribute, number>;
  readonly textSlots: Map<FunctionModelNode, SharedTextTargets>;
  readonly mountTargets: string[];
  readonly targets: Array<string | null>;
  requiredBindings: Set<string>;
  requiredProps: Set<string>;
  requiresPropsChanged: boolean;
  usesPropSelector: boolean;
}
