/**
 * Claim-phase cursor and activation primitives.
 *
 * This module owns the shared `{node}` cursor contract, the module-level activation
 * queue (M08-2 B2) and its owner/nested discipline, the compare-write slot
 * scheduler, and the mismatch helper every claim family reports through. The
 * namespace/directory assertions are a node-write primitive
 * (`claim-node-write.ts`).
 *
 * `CLAIM_ACTIVATION` is defined here and re-exported from `claim-emission.ts`,
 * so that module's served surface keeps its import path.
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { ClaimNodeWalk } from './claim-walk-contract.ts';
import { type ElementContext } from './structure-directory.ts';
import { emissionNodes, textSlotOrdinals } from './structure-emission-view.ts';
import {
  type FunctionModelNode,
  type FunctionExpressionRef,
} from '../../semantic-core/function-frontend.ts';
import { INTERNAL_PREFIX } from './emission-names.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, push, type SpanLike, originArgs } from './emission-text.ts';
import {
  type Dependency,
  recordFor,
  declareReads,
  dependencyNames,
  emitDependencySubscriptions,
} from './emission-dependencies.ts';
import { type InputValueClaim } from './attribute-write.ts';
import { emitRuntimeSignalSlot, type RuntimeSignalTracking } from './runtime-signal-slot.ts';

/**
 * Module-level activation queue for the shared-cursor claim path (M08-2 B2).
 * The cursor owner initializes it, nested component/recipe claims append to it,
 * and the owner captures it in `try`, clears it in `finally`, then drains the
 * captured local after the whole enclosing structure validated. A verify throw
 * therefore leaves no module-level queue behind.
 */
export const CLAIM_ACTIVATION: string = `${INTERNAL_PREFIX}claimPhase2`;

/**
 * The emitted mismatch expression. The message prefix, the code and the error
 * options live in the runtime (`claim-invariants.ts`); the compiler names the
 * helper and passes the detail, so no contract string is restated here. The
 * optional authored `anchor` only makes the runtime append its additive
 * ` (authored file:line:column)` suffix.
 */
export function claimError(state: EmitState, detail: string, anchor?: SpanLike): string {
  return `${state.helpers.use('leafClaimMismatch')}(${JSON.stringify(detail)}${originArgs(anchor, state)})`;
}

/** Same, for a generated detail expression (the strict list seed mismatch). */
export function claimErrorFrom(state: EmitState, detailExpr: string, anchor?: SpanLike): string {
  return `${state.helpers.use('leafClaimMismatch')}(${detailExpr}${originArgs(anchor, state)})`;
}

/** Emit a conditional leaf-claim mismatch. */
export function emitClaimMismatch(
  state: EmitState,
  condition: string,
  detail: string,
  anchor?: SpanLike,
): void {
  push(state, `if (${condition}) throw ${claimError(state, detail, anchor)};`);
}

export function emitClaimTake(
  state: EmitState,
  cursor: string,
  name: string,
  where: string,
  anchor?: SpanLike,
): void {
  if (state.emission.compactDom === true) {
    push(
      state,
      `const ${name} = ${state.helpers.use('claimTake')}(${cursor}, ${JSON.stringify(where)});`,
      anchor,
    );
    return;
  }
  push(state, `const ${name} = ${cursor}.node;`);
  emitClaimMismatch(state, `${name} == null`, `missing node at ${where}`, anchor);
  push(state, `${cursor}.node = ${name}.nextSibling;`);
}

export function emitClaimCursorEnd(
  state: EmitState,
  cursor: string,
  where: string,
  anchor?: SpanLike,
): void {
  if (state.emission.compactDom === true) {
    push(
      state,
      `${state.helpers.use('assertCursorEnd')}(${cursor}, ${JSON.stringify(where)});`,
      anchor,
    );
    return;
  }
  emitClaimMismatch(state, `${cursor}.node !== null`, `extra node at ${where}`, anchor);
}

/**
 * Root-region completeness check for a single-root element claim, emitted
 * BEFORE descending into the root element's children.
 *
 * A root-leading extra node that happens to share the expected root's tag and
 * static attribute seed passes the `/0` checks. Without this check the mismatch
 * only surfaces inside that foreign node (for example `expected element 'slot'
 * at /0/0`), where the recovery gate sees a mid-position `element-tag`
 * mismatch and would recover instead of failing closed as the spec requires
 * for a root-leading extra node. The single expected root must consume the
 * whole root region, so any remaining sibling is an extra root-level node and
 * is reported at `/` (a non-`element-tag` mismatch, hence nonrecoverable).
 *
 * In shared-cursor mode the cursor owner owns the region; a nested recipe
 * reusing the cursor is not authoritative for the root-region tail, so the
 * check is guarded by the shared owner flag exactly like the existing final
 * root tail check.
 */
export function emitClaimRootCursorEnd(state: EmitState, cursor: string, anchor?: SpanLike): void {
  if (state.claimCursorShared) {
    emitClaimMismatch(
      state,
      `${INTERNAL_PREFIX}cursorOwned && ${cursor}.node !== null`,
      'extra node at /',
      anchor,
    );
  } else {
    emitClaimCursorEnd(state, cursor, '/', anchor);
  }
}

interface PreparedSlot {
  readonly record: LoweredExpressionRecord;
  readonly dependencies: readonly Dependency[];
}

export function prepareClaimSlot(
  state: EmitState,
  expression: FunctionExpressionRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): PreparedSlot | null {
  const record = recordFor(state, expression, records);
  if (record === null || !declareReads(state, record)) return null;
  const dependencies = dependencyNames(state, record);
  if (dependencies === null) return null;
  return { record, dependencies };
}

/**
 * M08-2 B2: emit pending phase-2 steps at their current lexical position.
 *
 * The shared-cursor path wraps each emission in a closure pushed onto the
 * module-level activation queue, so block-scoped node bindings stay visible
 * while no subscription/write runs before the cursor owner has validated the
 * whole enclosing structure. That owner captures the queue in `try`, clears the
 * module global in `finally`, and drains the captured local afterwards. The
 * non-shared path keeps inline emission: its root structure check already runs
 * first (and its bindings are function scoped, so deferring would add no
 * safety).
 */
export function emitPhase2Steps(state: EmitState, steps: readonly (() => void)[]): void {
  if (steps.length === 0) return;
  const activation = state.claimActivationVar;
  if (activation === null) {
    for (const step of steps) step();
    return;
  }
  for (const step of steps) {
    push(state, `${activation}.push(() => {`);
    state.indent += 1;
    step();
    state.indent -= 1;
    push(state, '});');
  }
}

/**
 * Emit the shared-cursor owner check plus queue initialization. A nested claim
 * finds the module cursor non-null, appends to the owner's queue and never
 * initializes, captures, clears or drains it. The returned local is the
 * owner-only handoff slot: the success-path capture lands here and the
 * `finally` clears the module global on both exits.
 */
export function emitClaimQueueInit(state: EmitState, parentExpr: string): string {
  const stepsVar = nextName(state, 'phase2Steps');
  push(state, `let ${stepsVar} = null;`);
  push(state, `const ${INTERNAL_PREFIX}cursorOwned = ${INTERNAL_PREFIX}claimCursor === null;`);
  push(
    state,
    `if (${INTERNAL_PREFIX}cursorOwned) { ${INTERNAL_PREFIX}claimCursor = { node: ${parentExpr}.firstChild }; ${CLAIM_ACTIVATION} = []; }`,
  );
  return stepsVar;
}

/**
 * Success-only handoff. Emitted after the final structure check and every
 * owner-level phase-2 push, immediately before the `finally`: a verify throw
 * therefore never reaches it, while a successful owner detaches the queue from
 * the module global before the first step runs.
 */
export function emitClaimActivationCapture(state: EmitState, stepsVar: string): void {
  if (state.claimActivationVar !== CLAIM_ACTIVATION) return;
  push(state, `if (${INTERNAL_PREFIX}cursorOwned) ${stepsVar} = ${CLAIM_ACTIVATION};`);
}

/**
 * Owner-only release. Runs on success and on every pre-drain throw: cursor and
 * module queue both become null. A nested claim (`cursorOwned` false) is a
 * no-op, so it never detaches the enclosing owner's queue.
 */
export function emitClaimOwnerFinally(state: EmitState, restore?: string): void {
  push(
    state,
    `} finally { if (${INTERNAL_PREFIX}cursorOwned) { ${INTERNAL_PREFIX}claimCursor = null; ${CLAIM_ACTIVATION} = null; }${restore === undefined ? '' : ` ${restore}`} }`,
  );
}

/**
 * Drain the queue the owner captured in its `try`. Owner-only and success-only
 * by construction: the local array is already detached from the module global,
 * so an activation reentry started by a step owns a different queue and cannot
 * overwrite or extend this drain.
 */
export function emitClaimActivationDrain(state: EmitState, stepsVar: string): void {
  if (state.claimActivationVar !== CLAIM_ACTIVATION) return;
  const stepVar = nextName(state, 'phase2Step');
  push(state, `if (${INTERNAL_PREFIX}cursorOwned) {`);
  state.indent += 1;
  push(state, `for (const ${stepVar} of ${stepsVar}) ${stepVar}();`);
  state.indent -= 1;
  push(state, '}');
}

/**
 * Emit the initial write plus its refresh subscription. A zero-dependency slot
 * writes once and registers nothing. The write callback is the claim-period
 * helper: an equal value skips the DOM API, and a dependency still subscribes.
 */
export function emitClaimSlot(
  state: EmitState,
  dependencies: readonly Dependency[],
  anchor: SpanLike,
  write: (inputValueClaim?: InputValueClaim) => void,
  adoptsInputValue = false,
): void {
  const entry = state.claimEntry;
  // Outside a list-entry claim a zero-dependency slot is one write. Inside one
  // the slot must stay re-runnable: a keyed reuse rebinds the mapper parameter
  // and `update(next)` forces the same named refresh (the M06b2c rule).
  if (dependencies.length === 0 && entry === null && !adoptsInputValue) {
    write();
    return;
  }
  const refresh = nextName(state, 'refresh');
  const inputValueClaim = adoptsInputValue ? emitInputValueClaim(state, anchor) : undefined;
  push(state, `function ${refresh}() {`, anchor);
  state.indent += 1;
  write(inputValueClaim);
  state.indent -= 1;
  push(state, `}`);
  if (entry !== null) {
    entry.refreshes.push(refresh);
    entry.activate.push(() => {
      push(state, `${refresh}();`);
      if (dependencies.length > 0) {
        emitDependencySubscriptions(state, dependencies, refresh, anchor);
      }
    });
    return;
  }
  push(state, `${refresh}();`);
  emitDependencySubscriptions(state, dependencies, refresh, anchor);
}

function emitInputValueClaim(state: EmitState, anchor: SpanLike): InputValueClaim {
  const claim = {
    first: nextName(state, 'firstValueWrite'),
    previous: nextName(state, 'previousValue'),
  };
  push(state, `let ${claim.first} = true;`, anchor);
  push(state, `let ${claim.previous};`, anchor);
  return claim;
}

export function emitClaimRuntimeSignalSlot(
  state: EmitState,
  slot: PreparedSlot,
  tracking: RuntimeSignalTracking,
  anchor: SpanLike,
  write: (value: string, valueClaim?: InputValueClaim) => void,
  adoptsInputValue = false,
  accessor = '',
): void {
  const entry = state.claimEntry;
  const valueClaim = adoptsInputValue ? emitInputValueClaim(state, anchor) : undefined;
  emitRuntimeSignalSlot(
    state,
    slot.record,
    tracking,
    anchor,
    (value) => write(value, valueClaim),
    entry === null ? undefined : (refresh) => entry.refreshes.push(refresh),
    accessor,
  );
}

/** An adopted branch or entry owns its cursor and defers activation until its
 * structure is accepted. Its caller emits local bindings before walking. */
export function beginClaimChunk(
  state: EmitState,
  scope: string,
  entry: EmitState['claimEntry'],
  nodes: readonly FunctionModelNode[],
  stem: 'entryNodes' | 'branchNodes',
): {
  nodesVar: string;
  phase2: Array<() => void>;
  adopt(
    walk: ClaimNodeWalk,
    cursor: string,
    path: string,
    records: ReadonlyMap<string, LoweredExpressionRecord>,
    context: ElementContext,
    controlledSelect?: boolean,
  ): void;
  restore(): void;
} {
  const {
    scopeVar,
    textOrdinals,
    claimCursorShared,
    claimActivationVar,
    claimAdoptedVar,
    claimEntry,
  } = state;
  state.scopeVar = scope;
  state.claimCursorShared = false;
  state.claimActivationVar = null;
  state.claimEntry = entry;
  const prepared = emissionNodes(state, nodes);
  state.textOrdinals = textSlotOrdinals(prepared);
  const nodesVar = nextName(state, stem);
  const direct = prepared.some(({ kind }) => kind === 'component-ref');
  if (direct) state.claimAdoptedVar = nodesVar;
  push(state, `const ${nodesVar} = [];`);
  const phase2: Array<() => void> = [];
  return {
    nodesVar,
    phase2,
    adopt(walk, cursor, path, records, context, controlledSelect) {
      walk(
        state,
        prepared,
        cursor,
        path,
        records,
        phase2,
        (name) => push(state, `${nodesVar}.push(${name});`),
        (name, condition) => push(state, `if (${condition}) ${nodesVar}.push(${name});`),
        direct ? `(${cursor}.node?.parentNode ?? null)` : 'null',
        direct,
        context,
        controlledSelect,
      );
    },
    restore() {
      state.scopeVar = scopeVar;
      state.textOrdinals = textOrdinals;
      state.claimCursorShared = claimCursorShared;
      state.claimActivationVar = claimActivationVar;
      state.claimAdoptedVar = claimAdoptedVar;
      state.claimEntry = claimEntry;
    },
  };
}
