/**
 * Emit structural verification and activation over existing DOM.
 *
 * The claim phase's orchestration lives here: `emitClaimFunction` builds the
 * emit state, walks the admitted roots through `claim-walk.ts` and assembles the
 * phase result. The node families it dispatches to and the cursor/activation
 * machinery are cohesive sibling modules (Alpha18 L1 split); `CLAIM_ACTIVATION`
 * is defined in `claim-cursor.ts` and re-exported here, so this module's served
 * surface is unchanged.
 *
 * This module is also the claim walk's composition root. The walk and the
 * families it dispatches to are recursive, so the recursion is dependency-
 * injected rather than imported (see `claim-walk-contract.ts`): the entry
 * assembles the `ClaimNodeHandlers` table from the family modules and binds the
 * one `claimWalk`, `claim-walk.ts` receives the table as a parameter, and each
 * family receives the bound walk as a parameter. The import graph stays one-way
 * (entry -> families, walk -> contract/shared primitives only).
 */

import { createEmitState } from './component-state.ts';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import type { EmissionHelpers } from './runtime-imports.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { emitChildrenRecipeGuard } from './children-channel.ts';
import {
  type FunctionModelComponent,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { type IrDiagnostic } from '../types.ts';
import { type EmissionSegment } from '../../semantic-core/source-map.ts';
import {
  INTERNAL_PREFIX,
  IDENTIFIER_PATTERN,
  CLAIM_SUFFIX,
  MOUNT_SCOPE,
  MOUNT_HOST,
  TRANSACTION_VAR,
  CLAIM_PARENT,
  MOUNT_PROPS,
} from './emission-names.ts';
import { type EmitState, type ExpressionPlacement, type RetentionPlan } from './emission-state.ts';
import { type LeafEmissionContext } from './emission-context.ts';
import { nextName, push, fragmentLineCount, shiftGeneratedLines } from './emission-text.ts';
import { emitHostBindings } from './emission-dependencies.ts';
import { collectComponentLocals } from './resource-locals.ts';
import { emitUnretainedSetup, setupConditions } from './setup-emission.ts';
import { staticElementDirectory } from './structure-directory.ts';
import { type ClaimContext, componentClaimable } from './structure-claimability.ts';
import { assertTextBoundaryContext } from './structure-text.ts';
import {
  emitSetupAlias,
  emitJoinTransaction,
  emitLifecycleReplay,
  emitLifecycleEnvReplay,
} from './instance-replay.ts';
import { ROOT_SETUP_HOST_PROPERTY, LEAF_SETUP_HOST_PROPERTY } from './instance-setup-contract.ts';
import { componentUsesContextIntrinsic } from './instance-context-emission.ts';
import {
  claimContextFor,
  emitClaimChildrenProjection,
  emitClaimComponentRef,
  emitClaimInsertion,
  emitClaimTimeRecipes,
} from './claim-composition.ts';
import { emitConditionClaim } from './claim-condition.ts';
import { emitClaimList } from './claim-list.ts';
import {
  CLAIM_ACTIVATION,
  claimError,
  emitClaimActivationCapture,
  emitClaimActivationDrain,
  emitClaimCursorEnd,
  emitClaimOwnerFinally,
  emitClaimQueueInit,
  emitPhase2Steps,
} from './claim-cursor.ts';
import {
  compactClaimPrologueLines,
  hasMultipleClaimElements,
  emitClaimHtmlNamespace,
  emitClaimedDirectory,
} from './claim-node-write.ts';
import { emitClaimInto } from './claim-walk.ts';
import { type ClaimNodeHandlers, type ClaimNodeWalk } from './claim-walk-contract.ts';

/**
 * The claim walk's dispatched handlers, assembled from the family modules. The
 * condition and list entries inject the bound `claimWalk` (their nested chunk
 * builders claim children through it); the composition handlers need no
 * recursion of their own — `emitClaimTimeRecipes` receives the walk directly.
 */
const claimHandlers: ClaimNodeHandlers = {
  condition: (...args) => emitConditionClaim(...args, claimWalk),
  list: (...args) => emitClaimList(...args, claimWalk),
  insertion: emitClaimInsertion,
  childrenProjection: emitClaimChildrenProjection,
  componentRef: emitClaimComponentRef,
};

/**
 * The ONE bound claim walk: `claim-walk.ts`'s `emitClaimInto` with the handler
 * table above already supplied. Hoisted as a function declaration so the table
 * above may name it; it is only ever CALLED at emit time, after module
 * evaluation has initialised both bindings.
 */
function claimWalk(...args: Parameters<ClaimNodeWalk>): void {
  emitClaimInto(claimHandlers, ...args);
}

/**
 * True when a component's root set is exactly one element after flattening
 * fragments. Such a claim must consume the whole root region; the element
 * claim's early tail check then distinguishes a root-leading extra node from
 * a recoverable mid-position mismatch inside the real root.
 */
function hasSingleRootElement(nodes: readonly FunctionModelNode[]): boolean {
  const flat: FunctionModelNode[] = [];
  const visit = (list: readonly FunctionModelNode[]): void => {
    for (const node of list) {
      if (node.kind === 'fragment') visit(node.children);
      else flat.push(node);
    }
  };
  visit(nodes);
  return flat.length === 1 && flat[0]!.kind === 'element';
}

interface ClaimEmission {
  readonly lines: string[];
  readonly diagnostics: readonly IrDiagnostic[];
  readonly segments: readonly EmissionSegment[];
  readonly placements: readonly ExpressionPlacement[];
  readonly usesRetainedNodes?: boolean;
  readonly usesPropSelector?: boolean;
}

/**
 * Emit the claim walk's skip of the borrowed marked-stylesheet-link prefix
 * (M09-2e / #1803 D-claim-prefix, widened by F16; S1-05).
 *
 * ONE spelling for both cursor forms: the general cursor walk and the
 * shared-cursor owner call this emitter, and the predicate is the leaf-runtime
 * helper re-exported from the canonical marked-style-delivery owner
 * (`style-link-tags.ts` `isMarkedStyleDeliveryNode`), never an inline
 * `nodeName === "LINK"` test with a private marker check. The claim steps over
 * borrowed server DOM (marked external links or marked inline DSD styles); it
 * never adopts, trusts, moves or rewrites a delivery node.
 */
function emitMarkedStyleLinkPrefixSkip(state: EmitState, nodeVar: string): void {
  const isMarkedStyleDeliveryNode = state.helpers.use('isMarkedStyleDeliveryNode');
  push(
    state,
    `while (${nodeVar} !== null && ${isMarkedStyleDeliveryNode}(${nodeVar})) ${nodeVar} = ${nodeVar}.nextSibling;`,
  );
}

/** True while the claim runs against a recovery staging clone. */
function claimRehearsalExpression(): string {
  const property = JSON.stringify(CLAIM_REHEARSAL_PROPERTY);
  return `${CLAIM_PARENT}?.[${property}] === true || ${MOUNT_SCOPE}?.[${property}] === true`;
}

/** Emit a block skipped during a pure claim rehearsal validation. */
function emitLiveClaimOnly(state: EmitState, emitBody: () => void): void {
  push(state, `if (!(${claimRehearsalExpression()})) {`);
  state.indent += 1;
  emitBody();
  state.indent -= 1;
  push(state, '}');
}

export function emitClaimFunction(
  file: string,
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  /** The ONE per-emission module context this claim body belongs to. */
  emission: LeafEmissionContext,
  sharedClaimCursor: boolean,
  rootSetup: boolean,
  /**
   * `16b-CTX`: whether the body aliases the retained setup record. It is the
   * SAME fact `emitComponent` computed for the mount (setup locals present, or a
   * context intrinsic whose owner scope the factory carries), passed in so the
   * claim makes the identical decision and a hook-only component keeps its
   * exact pre-existing bytes.
   */
  aliasesSetupRecord: boolean,
  rootComponent: boolean,
  connectReplaySource: 'bindings' | 'setup' | null,
  connectEnvReplaySource: 'bindings' | 'setup' | null,
  retention: RetentionPlan | null,
  claimStyleLinkPrefix: boolean,
  crossModuleChildren: boolean,
  helpers: EmissionHelpers,
  /**
   * A18-06 increment B: a cross-module recipe child's own reactive resources
   * are created PER PROJECTION inside this claim body (the child has no retained
   * setup record and the frozen entry has no setup member). The claim therefore
   * re-creates them from the same deterministic initializers the SSR producer
   * evaluated, so the adopted bytes and the claimed state describe one value.
   */
  projectionOwnState = false,
): ClaimEmission | null {
  const ctx: ClaimContext = claimContextFor(
    component,
    componentByName,
    emission.externalComponents?.byName,
  );
  if (!componentClaimable(component, ctx)) return null;
  const inherited = emission.inheritedNamespace.has(`c:${component.name}`);
  const context = inherited ? 'inherited' : 'html';
  const rootDirectory = inherited ? null : staticElementDirectory(component.roots);
  const rootOnlyElement = hasSingleRootElement(component.roots);
  const useShared = sharedClaimCursor && rootDirectory === null;
  const propsName = component.propsParam;
  const state = createEmitState(component, file, componentByName, emission, helpers, {
    kind: 'claim',
    sharedCursor: useShared,
    styleLinkPrefix: claimStyleLinkPrefix && rootComponent,
    retention,
    crossModuleChildren,
    projectionOwnState,
  });
  const sharedBindPlan = emission.sharedBindings?.get(component) ?? null;
  state.sharedBindPlan = sharedBindPlan;
  if (!assertTextBoundaryContext(state, component.roots)) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      segments: [],
      placements: [],
    };
  }
  // A18-06 increment B: the SAME shared classification pass the mount body uses.
  const localLines = collectComponentLocals(state, component, records, { projectionOwnState });
  const conditions = setupConditions(state, records);
  const leafSetup = state.leafBody && localLines.length > 0;
  // 16b-LC retained-child: the ROOT retaining body opens exactly one instance pass before
  // any claim work, so a failed claim is evicted by the shell's abort. Only the
  // root body has a ledger; every leaf/legacy/recipe body emits no ledger text.
  if (state.retainBody) {
    // 16b-LC depth >= 2: capture the token only when a retained child is
    // itself a retaining body; a depth-1 module keeps the bare call bytes.
    const beginCall = `${state.helpers.use('beginInstancePass')}(${MOUNT_HOST}.instance)`;
    if (state.retention?.transaction === true) {
      push(state, `let ${TRANSACTION_VAR};`);
      push(state, `if (!(${claimRehearsalExpression()})) ${TRANSACTION_VAR} = ${beginCall};`);
    } else {
      push(state, `if (!(${claimRehearsalExpression()})) ${beginCall};`);
    }
  }
  const phase2: Array<() => void> = [];
  if (sharedBindPlan !== null) {
    phase2.push(() => {
      if (sharedBindPlan.targets.some((target) => target === null)) {
        throw new Error('internal: shared binding target was not recorded by the claim walk');
      }
      push(
        state,
        `${sharedBindPlan.name}(${MOUNT_SCOPE}, ${MOUNT_PROPS}, ${MOUNT_HOST}, [${sharedBindPlan.targets.join(', ')}]);`,
        component.span,
      );
    });
  }
  // M08-2 B2: only the shared-cursor claim queues activation. Its per-element
  // blocks are flushed before the enclosing cursor owner's final structure
  // check, so they must append closures and let the owner drain after that
  // check. The non-shared path already validates its root before phase 2.
  state.claimActivationVar = useShared ? CLAIM_ACTIVATION : null;
  if ((useShared || rootDirectory === null) && hasMultipleClaimElements(component, useShared)) {
    state.claimCompact = {
      file,
      usedSvg: false,
      usedHtmlInSvg: false,
      usedFile: false,
      usedLoc: false,
      usedEmpty: false,
      usedClaimEl: false,
    };
  }
  const rootAdoptedVar = useShared ? null : nextName(state, 'adopted');
  // Both cursor paths consume the same setup. Aliasing the retained record
  // prevents a second evaluation of authored setup effects during claim.
  let scoped = false;
  if (rootSetup && aliasesSetupRecord) {
    emitSetupAlias(state, localLines, ROOT_SETUP_HOST_PROPERTY);
  } else if (leafSetup && (localLines.length > 0 || componentUsesContextIntrinsic(component))) {
    emitSetupAlias(state, localLines, LEAF_SETUP_HOST_PROPERTY);
  } else {
    scoped = emitUnretainedSetup(state, localLines, conditions);
  }
  emitJoinTransaction(state, claimRehearsalExpression());
  if (!useShared) push(state, `const ${rootAdoptedVar} = [];`);
  // M09-2e / #1803 + F16: a DSD template may PREFIX its claimed content with
  // canonical marked stylesheet links — this module's own declared sheets, or a
  // nested LIGHT child's sheets the runtime lifted into the template. Both claim
  // forms skip exactly that leading run: the general cursor walk below, and the
  // directory consumer (`openStaticSiblingDirectory`), whose parse starts after
  // the run when the claim parent is the ShadowRoot. The prefix is a property of
  // the TEMPLATE, never of this module's styling declaration, so the directory
  // fast path stays available for every root shape and the admissibility of the
  // shape is unchanged.
  if (!useShared && rootDirectory !== null) {
    for (const interior of emitClaimedDirectory(state, CLAIM_PARENT, rootDirectory)) {
      push(state, `${rootAdoptedVar}.push(${interior});`);
    }
  } else if (!useShared) {
    emitClaimHtmlNamespace(state, CLAIM_PARENT, '/', component.span, context);
    const rootCursor = nextName(state, 'cursor');
    if (state.claimStyleLinkPrefix) {
      // D-claim-prefix (M09-2e / #1803, widened by F16): a DSD template may
      // declare canonical marked `<link>` nodes BEFORE the authored content —
      // this module's own sheets, or a nested LIGHT child's lifted sheets. They
      // are borrowed server DOM: the claim adopts the authored nodes after them
      // and never writes, moves or duplicates a link. The skip is exactly the
      // marked-LINK run; an unmarked link, a marked non-link, or a marked link
      // anywhere past the run stays a structural mismatch.
      const startVar = nextName(state, 'claimStart');
      push(state, `let ${startVar} = ${CLAIM_PARENT}.firstChild;`);
      emitMarkedStyleLinkPrefixSkip(state, startVar);
      push(state, `const ${rootCursor} = { node: ${startVar} };`);
    } else {
      push(state, `const ${rootCursor} = { node: ${CLAIM_PARENT}.firstChild };`);
    }
    claimWalk(
      state,
      component.roots,
      rootCursor,
      '',
      records,
      phase2,
      (name) => {
        push(state, `${rootAdoptedVar}.push(${name});`);
      },
      (name, condition) => {
        push(state, `if (${condition}) ${rootAdoptedVar}.push(${name});`);
      },
      CLAIM_PARENT,
      true,
      context,
      undefined,
      rootOnlyElement,
    );
    emitClaimCursorEnd(state, rootCursor, '/', component.span);
  } else {
    emitChildrenRecipeGuard(state, component.name);
    emitClaimHtmlNamespace(state, CLAIM_PARENT, '/', component.span, context);
    emitClaimTimeRecipes(state, file, records, claimWalk);
    const adoptedVar = nextName(state, 'adopted');
    state.claimAdoptedVar = adoptedVar;
    push(state, `const ${adoptedVar} = [];`);
    const activationSteps = emitClaimQueueInit(state, CLAIM_PARENT);
    if (state.claimStyleLinkPrefix) {
      // D-claim-prefix (M09-2e / #1803) for the shared-cursor owner: the
      // module-level cursor was initialized at `parent.firstChild`; skip exactly
      // the canonical marked stylesheet links before the authored walk through
      // the SAME emitted predicate as the general cursor form (S1-05).
      emitMarkedStyleLinkPrefixSkip(state, '__oe_claimCursor.node');
    }
    push(state, 'try {');
    state.indent += 1;
    claimWalk(
      state,
      component.roots,
      '__oe_claimCursor',
      '',
      records,
      phase2,
      (name) => {
        push(state, `${adoptedVar}.push(${name});`);
      },
      (name, condition) => {
        push(state, `if (${condition}) ${adoptedVar}.push(${name});`);
      },
      CLAIM_PARENT,
      true,
      context,
      undefined,
      rootOnlyElement,
    );
    push(
      state,
      `if (__oe_cursorOwned && __oe_claimCursor.node !== null) throw ${claimError(state, 'extra node at /', component.span)};`,
    );
    emitLiveClaimOnly(state, () => {
      emitPhase2Steps(state, phase2);
      emitClaimActivationCapture(state, activationSteps);
    });
    state.indent -= 1;
    emitClaimOwnerFinally(state);
    emitLiveClaimOnly(state, () => emitClaimActivationDrain(state, activationSteps));
    if (state.retainBody) {
      push(
        state,
        `if (!(${claimRehearsalExpression()})) ${state.helpers.use('endInstancePass')}(${MOUNT_HOST}.instance);`,
      );
    }
    push(state, `return ${adoptedVar};`);
  }
  if (state.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      segments: [],
      placements: [],
    };
  }
  if (!useShared) {
    if (phase2.length > 0) emitLiveClaimOnly(state, () => emitPhase2Steps(state, phase2));
    if (state.retainBody) {
      push(
        state,
        `if (!(${claimRehearsalExpression()})) ${state.helpers.use('endInstancePass')}(${MOUNT_HOST}.instance);`,
      );
    }
    push(state, `return ${rootAdoptedVar};`);
  }
  if (scoped) push(state, '}');

  const prologue: string[] = [
    `function ${component.name}${CLAIM_SUFFIX}(${MOUNT_SCOPE}, ${MOUNT_PROPS}, ${MOUNT_HOST}, ${CLAIM_PARENT}) {`,
  ];
  if (
    propsName !== null &&
    IDENTIFIER_PATTERN.test(propsName) &&
    !propsName.startsWith(INTERNAL_PREFIX)
  ) {
    prologue.push(`  const ${propsName} = ${MOUNT_PROPS};`);
  }
  emitHostBindings(state, prologue);
  // `16b-LC` option 1a: the claim is a NEW connection, so the retained connect
  // callbacks are replayed here on the fresh per-connection scope before any
  // claim work. No setup is repeated (the callbacks come from the retained
  // instance record) and the probe is absent on the hook-free bytes path.
  if (connectReplaySource !== null) {
    const lines = emitLifecycleReplay(state, connectReplaySource);
    const guard = claimRehearsalExpression();
    prologue.push(`  if (!(${guard})) {`);
    for (const line of lines) prologue.push(`  ${line}`);
    prologue.push('  }');
  }
  if (connectEnvReplaySource !== null) {
    const lines = emitLifecycleEnvReplay(state, connectEnvReplaySource);
    const guard = claimRehearsalExpression();
    prologue.push(`  if (!(${guard})) {`);
    for (const line of lines) prologue.push(`  ${line}`);
    prologue.push('  }');
  }
  for (const line of compactClaimPrologueLines(state)) prologue.push(line);
  const shift = fragmentLineCount(prologue);
  return {
    lines: [...prologue, ...state.lines, '}', ''],
    usesRetainedNodes: !!state.usesRetainedNodes,
    usesPropSelector: state.usesPropSelector,
    diagnostics: [],
    segments: shiftGeneratedLines(state.segments, shift),
    placements: shiftGeneratedLines(state.placements, shift),
  };
}

export { CLAIM_ACTIVATION } from './claim-cursor.ts';
