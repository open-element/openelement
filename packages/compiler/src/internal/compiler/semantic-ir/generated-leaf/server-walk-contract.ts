/**
 * The dependency-inversion seam of the dynamic SSR walk.
 *
 * `server-walk.ts` renders one admitted tree (`emitDynamicSsrNodes`) and
 * delegates the element case to `server-element.ts`. The two are mutually
 * recursive by construction: the walk renders an element by calling the element
 * emitter, and the element emitter renders its children by calling the walk
 * back.
 *
 * The recursion is NOT expressed as imports. The entry module
 * (`server-producer.ts`, the one module that invokes the walk) assembles the
 * `SsrNodeHandlers` table and binds the ONE recursive `SsrNodeWalk`;
 * `server-walk.ts` receives the table as a parameter, and `server-element.ts`
 * receives the bound walk as a parameter. Both sides depend on this module —
 * the abstraction — instead of on each other, so the static import graph stays
 * one-way:
 *
 *   server-producer.ts (entry) -> server-walk.ts, server-element.ts
 *   the walk and the element    -> this contract + the shared primitives
 *
 * These are types only. Nothing here binds a callback at module evaluation, so
 * no module-evaluation-order (TDZ) coupling survives the seam.
 */
import {
  type FunctionModelElement,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState } from './emission-state.ts';
import { type SlotAnchors } from './structure-emission-view.ts';

/** Controlled `select` bookkeeping threaded through one SSR element render. */
export interface SsrSelectContext {
  readonly value: string;
  readonly multiple: string;
  readonly state: string;
}

/** The form-control context one SSR element render inherits from its parent. */
export interface SsrFormContext {
  readonly select?: SsrSelectContext;
  readonly optionText?: string;
}

/** One slot's projection group for a nested light host. */
export interface SsrCompositionGroups {
  readonly groups: string;
}

/**
 * One dynamic SSR walk over a node list: render the admitted tree into `outVar`
 * and return false for any shape outside the dynamic leaf slice. The entry
 * binds the ONE implementation (`emitDynamicSsrNodes`); the element emitter
 * calls back through this value instead of importing the walk module.
 */
export type SsrNodeWalk = (
  state: EmitState,
  nodes: readonly FunctionModelNode[],
  outVar: string,
  markers: boolean,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  slots: SlotAnchors | null,
  slotCaptureVar?: string,
  formContext?: SsrFormContext,
  composition?: SsrCompositionGroups,
) => boolean;

/**
 * The node-kind handlers `emitDynamicSsrNodes` dispatches to, assembled by the
 * entry from the family modules. The element entry is the element emitter with
 * the bound `SsrNodeWalk` already injected, so the walk never imports the
 * element module.
 */
export interface SsrNodeHandlers {
  readonly element: (
    state: EmitState,
    node: FunctionModelElement,
    outVar: string,
    markers: boolean,
    records: ReadonlyMap<string, LoweredExpressionRecord>,
    slots: SlotAnchors | null,
    slotCaptureVar: string | undefined,
    formContext: SsrFormContext | undefined,
  ) => boolean;
}
