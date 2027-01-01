/**
 * The dependency-inversion seam of the claim walk.
 *
 * `claim-walk.ts` is the phase's one node dispatch (`emitClaimInto`); the
 * cohesive family modules it dispatches to are `claim-condition.ts`,
 * `claim-list.ts` and `claim-composition.ts` (plus the shared node writes in
 * `claim-node-write.ts` and the cursor machinery in `claim-cursor.ts`). The
 * walk and those families are mutually recursive by construction: the walk
 * calls a family handler, and the handler claims its nested children by calling
 * the walk back.
 *
 * The recursion is NOT expressed as imports. The entry module
 * (`claim-emission.ts`) assembles the `ClaimNodeHandlers` table from the family
 * modules and binds the ONE recursive `ClaimNodeWalk`; `claim-walk.ts` receives
 * the table as a parameter, and each family receives the bound walk as a
 * parameter. Both sides depend on this module — the abstraction — instead of on
 * each other, so the static import graph stays one-way:
 *
 *   claim-emission.ts (entry) -> claim-walk.ts, claim-condition.ts,
 *                                claim-list.ts, claim-composition.ts
 *   the walk and the families  -> this contract + the shared primitives
 *
 * These are types only. Nothing here binds a callback at module evaluation, so
 * no module-evaluation-order (TDZ) coupling survives the seam: an import order
 * change cannot turn a hoisted function declaration into a temporal-dead-zone
 * read.
 */
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionModelChildrenProjection,
  type FunctionModelComponentRef,
  type FunctionModelCondition,
  type FunctionModelInsertionSite,
  type FunctionModelList,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { ElementContext } from './structure-directory.ts';
import { type EmitState } from './emission-state.ts';

/**
 * One claim walk over a node list: adopt the existing DOM against `cursor`,
 * queue activation work on `phase2`, and report adopted node names through
 * `adopt` / `adoptIf`. The entry binds the ONE implementation
 * (`emitClaimInto`); every family calls back through this value instead of
 * importing the walk module.
 */
export type ClaimNodeWalk = (
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  cursor: string,
  path: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  phase2: Array<() => void>,
  adopt: (name: string) => void,
  adoptIf: (name: string, condition: string) => void,
  parentExpr: string,
  collect: boolean,
  context?: ElementContext,
  controlledSelect?: boolean,
  /**
   * True only for the top-level call while the component's whole root set is
   * one element (fragments flattened). The element claim then verifies the
   * root region has no sibling after the root before descending, so a
   * root-leading extra node that shares the root tag fails closed at `/`
   * instead of surfacing as a recoverable `/0/...` mismatch.
   */
  rootOnlyElement?: boolean,
) => void;

/**
 * The node-kind handlers `emitClaimInto` dispatches to, assembled by the entry
 * from the family modules. Each entry is the family function with the bound
 * `ClaimNodeWalk` already injected, so the walk itself never imports a family.
 */
export const NO_OP_ADOPT = (): void => {};

export interface ClaimNodeHandlers {
  readonly condition: (
    state: EmitState,
    node: FunctionModelCondition,
    cursor: string,
    path: string,
    records: ReadonlyMap<string, LoweredExpressionRecord>,
    phase2: Array<() => void>,
    adopt: (name: string) => void,
    context: ElementContext,
  ) => void;
  readonly list: (
    state: EmitState,
    node: FunctionModelList,
    cursor: string,
    path: string,
    records: ReadonlyMap<string, LoweredExpressionRecord>,
    phase2: Array<() => void>,
    adopt: (name: string) => void,
    context: ElementContext,
    controlledSelect: boolean,
  ) => void;
  readonly insertion: (
    state: EmitState,
    node: FunctionModelInsertionSite,
    parentExpr: string,
    collect: boolean,
    context: ElementContext,
  ) => void;
  readonly childrenProjection: (
    state: EmitState,
    node: FunctionModelChildrenProjection,
    parentExpr: string,
    collect: boolean,
  ) => void;
  readonly componentRef: (
    state: EmitState,
    node: FunctionModelComponentRef,
    records: ReadonlyMap<string, LoweredExpressionRecord>,
    parentExpr: string,
    collect: boolean,
    cursor: string,
    phase2: Array<() => void>,
    context: ElementContext,
  ) => void;
}
