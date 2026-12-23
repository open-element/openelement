/**
 * The mount walk's one shared recursive entry point.
 *
 * The dispatcher core (`mount-emission.ts`) imports every emitter family it
 * dispatches to; the branch/list/recipe families emit a nested node body back
 * through THIS module's `emitNode`, never through the core. The static import
 * graph is therefore acyclic — core -> families -> dispatch — so no nested-body
 * callback can become a module-evaluation-time reference (TDZ) or a symmetric
 * cycle the next edit silently deepens.
 *
 * The core owns the implementation and binds it once at module evaluation
 * (`registerMountDispatcher`). Calling a family emitter directly without the
 * core ever being imported is a programming error and fails loudly here rather
 * than dropping a body.
 */
import { type FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState } from './emission-state.ts';
import type { ElementContext } from './structure-directory.ts';
import { type SinkEntry } from './mount-sink.ts';

/** One recursive mount walk: emit a function-model node into the current sink. */
export type MountNodeDispatcher = (
  state: EmitState,
  node: FunctionModelNode,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context?: ElementContext,
  controlledSelect?: boolean,
) => void;

let dispatcher: MountNodeDispatcher | undefined;

/** Bind the one implementation (called by the mount core's module evaluation). */
export function registerMountDispatcher(dispatch: MountNodeDispatcher): void {
  dispatcher = dispatch;
}

/**
 * Emit one nested node body through the registered dispatcher. Same contract as
 * the core's `emitNode`; the emitter families call this for the bodies they
 * nest (branch builders, list entry builders, recipes, mounted directories).
 */
export function emitNode(...args: Parameters<MountNodeDispatcher>): void {
  if (dispatcher === undefined) {
    throw new Error(
      'mount-dispatch: nested mount emission was requested before the mount core was ' +
        'initialised; import mount-emission.ts (its module evaluation registers the dispatcher) ' +
        'before calling a mount emitter family directly',
    );
  }
  dispatcher(...args);
}
