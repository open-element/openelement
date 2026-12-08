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

import type { EmissionHelpers } from './runtime-imports.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import { type IrDiagnostic } from '../types.ts';
import { type EmissionSegment } from '../../semantic-core/source-map.ts';
import {
  INTERNAL_PREFIX,
  type EmitState,
  type LeafEmissionContext,
  nextName,
  push,
  IDENTIFIER_PATTERN,
  type ExpressionPlacement,
  CLAIM_SUFFIX,
  MOUNT_SCOPE,
  type RetentionPlan,
  MOUNT_HOST,
  TRANSACTION_VAR,
  CLAIM_PARENT,
  MOUNT_PROPS,
  fragmentLineCount,
} from './emission.ts';
import { collectComponentLocals } from './resource-locals.ts';
import { emitUnretainedSetup, setupConditions } from './setup-emission.ts';
import {
  textSlotOrdinals,
  staticElementDirectory,
  type ClaimContext,
  assertTextBoundaryContext,
  componentClaimable,
  isDirectoryRootComponent,
  componentProjectsChildren,
  declaredRecipeIdSet,
} from './structure.ts';
import {
  emitSetupAlias,
  ROOT_SETUP_HOST_PROPERTY,
  componentUsesContextIntrinsic,
  LEAF_SETUP_HOST_PROPERTY,
  emitJoinTransaction,
  emitLifecycleReplay,
  emitLifecycleEnvReplay,
} from './instance-emission.ts';
import {
  claimContextFor,
  emitClaimChildrenProjection,
  emitClaimComponentRef,
  emitClaimInsertion,
  emitClaimTimeRecipes,
} from './claim-composition.ts';
import { emitConditionClaim } from './claim-condition.ts';
import { avoidShadowedListMinimum, emitClaimList } from './claim-list.ts';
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
  countClaimFootprint,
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

interface ClaimEmission {
  readonly lines: string[];
  readonly diagnostics: readonly IrDiagnostic[];
  readonly segments: readonly EmissionSegment[];
  readonly placements: readonly ExpressionPlacement[];
  readonly usesPropSelector?: boolean;
}

/**
 * Emit the claim walk's skip of the borrowed marked-stylesheet-link prefix
 * (M09-2e / #1803 D-claim-prefix, widened by F16; S1-05).
 *
 * ONE spelling for both cursor forms: the general cursor walk and the
 * shared-cursor owner call this emitter, and the predicate is the leaf-runtime
 * helper re-exported from the canonical marked-link owner
 * (`style-link-tags.ts` `isMarkedStyleLinkNode`), never an inline
 * `nodeName === "LINK"` test with a private marker check. The claim steps over
 * borrowed server DOM; it never adopts, trusts, moves or rewrites a link.
 */
function emitMarkedStyleLinkPrefixSkip(state: EmitState, nodeVar: string): void {
  const isMarkedStyleLinkNode = state.helpers.use('isMarkedStyleLinkNode');
  push(
    state,
    `while (${nodeVar} !== null && ${isMarkedStyleLinkNode}(${nodeVar})) ${nodeVar} = ${nodeVar}.nextSibling;`,
  );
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
  const useShared = sharedClaimCursor && !isDirectoryRootComponent(component);
  const projectsChildren = componentProjectsChildren(component);
  const propsName = component.propsParam;
  const state: EmitState = {
    component,
    emission,
    helpers,
    usesPropSelector: false,
    lines: [],
    physicalLine: 0,
    indent: 1,
    diagnostics: [],
    requiredBindings: new Set(),
    requiredProps: new Set(),
    hostBindings: new Set(),
    localResources: new Set(),
    counter: { value: 0 },
    propsName,
    requiresPropsChanged: false,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
    scopeVar: MOUNT_SCOPE,
    hostVar: MOUNT_HOST,
    componentByName,
    declaredRecipeIds: declaredRecipeIdSet(component),
    recipeNames: new Set(),
    recipeVars: new Map(),
    entryNames: new Set(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: projectsChildren ? `${INTERNAL_PREFIX}childrenRecipe` : null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: null,
    directorySource: `${file}#${component.name}`,
    claimCursorShared: useShared,
    claimStyleLinkPrefix: claimStyleLinkPrefix && rootComponent,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: false,
    emitTextBoundaries: true,
    textOrdinals: textSlotOrdinals(component.roots),
    claimEntry: null,
    retention,
    retainBody: retention !== null && retention.rootName === component.name,
    leafBody: retention?.leafBodies.has(component.name) === true,
    retainsChildren: retention?.retainingBodies.has(component.name) === true,
    claimTimeRecipeDepth: 0,
    crossModuleChildren,
    projectionOwnState,
  };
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
  const imports = emission.imports;
  state.claimShadowsMath =
    propsName === 'Math' ||
    localLines.some(({ name }) => name === 'Math') ||
    imports?.byLocal.has('Math') === true ||
    imports?.preambleShadowsMath === true;
  const conditions = setupConditions(state, records);
  const leafSetup = state.leafBody && localLines.length > 0;
  // 16b-LC retained-child: the ROOT retaining body opens exactly one instance pass before
  // any claim work, so a failed claim is evicted by the shell's abort. Only the
  // root body has a ledger; every leaf/legacy/recipe body emits no ledger text.
  if (state.retainBody) {
    // 16b-LC depth >= 2: capture the token only when a retained child is
    // itself a retaining body; a depth-1 module keeps the bare call bytes.
    const beginCall = `${state.helpers.use('beginInstancePass')}(${MOUNT_HOST}.instance)`;
    push(
      state,
      state.retention?.transaction === true
        ? `const ${TRANSACTION_VAR} = ${beginCall};`
        : `${beginCall};`,
    );
  }
  const phase2: Array<() => void> = [];
  // M08-2 B2: only the shared-cursor claim queues activation. Its per-element
  // blocks are flushed before the enclosing cursor owner's final structure
  // check, so they must append closures and let the owner drain after that
  // check. The non-shared path already validates its root before phase 2.
  state.claimActivationVar = useShared ? CLAIM_ACTIVATION : null;
  const rootDirectory = staticElementDirectory(component.roots);
  const footprint = countClaimFootprint(component, useShared, !useShared && rootDirectory !== null);
  if (footprint.htmlElements >= 2) {
    state.claimCompact = {
      file,
      enableClaimEl: true,
      usedFile: false,
      usedLoc: false,
      usedEmpty: false,
      usedClaimEl: false,
    };
  }
  const rootAdoptedVar = useShared ? null : nextName(state, 'adopted');
  if (!useShared) {
    // Local snapshots are setup work (B1). A non-root chunk evaluates them once
    // before the claim walk reads them (authored side effects therefore run
    // during claim); the ROOT aliases the retained `createInstance` record
    // instead and never re-runs an initializer (T3 / 16b-LC-1).
    if (rootSetup && aliasesSetupRecord) {
      // `16b-CTX`: the alias prologue also declares the retained OWNER SCOPE
      // (from the record's `__oe_contextScope` field), so a context-only root
      // with no setup locals still aliases rather than falling through. A
      // HOOK-only root keeps the pre-existing no-op fallback (byte identity).
      emitSetupAlias(state, localLines, ROOT_SETUP_HOST_PROPERTY);
    } else if (leafSetup && (localLines.length > 0 || componentUsesContextIntrinsic(component))) {
      emitSetupAlias(state, localLines, LEAF_SETUP_HOST_PROPERTY);
    } else {
      emitUnretainedSetup(state, localLines, conditions);
    }
    emitJoinTransaction(state);
    push(state, `const ${rootAdoptedVar} = [];`);
  }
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
    emitClaimHtmlNamespace(state, CLAIM_PARENT, '/', component.span);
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
    );
    emitClaimCursorEnd(state, rootCursor, '/', component.span);
  } else {
    // Shared-cursor claim: both branches of the claim walk read the same setup
    // names, so this branch aliases the retained root record exactly like the
    // non-shared one instead of re-evaluating the setup initializers.
    if (rootSetup && aliasesSetupRecord) {
      emitSetupAlias(state, localLines, ROOT_SETUP_HOST_PROPERTY);
    } else if (leafSetup && (localLines.length > 0 || componentUsesContextIntrinsic(component))) {
      emitSetupAlias(state, localLines, LEAF_SETUP_HOST_PROPERTY);
    } else {
      emitUnretainedSetup(state, localLines, conditions);
    }
    emitJoinTransaction(state);
    if (state.childrenRecipeVar !== null) {
      push(state, `const ${state.childrenRecipeVar} = ${MOUNT_PROPS}.children;`);
      push(
        state,
        `if (${state.childrenRecipeVar} == null || typeof ${state.childrenRecipeVar} !== "object" || typeof ${state.childrenRecipeVar}.mount !== "function" || ${state.childrenRecipeVar}.definitionOwner == null) throw new Error("OEIR_LEAF_MISSING_CHILDREN: component '<${component.name}>' projects props.children but the mounted instance was given no children recipe");`,
      );
    }
    emitClaimHtmlNamespace(state, CLAIM_PARENT, '/', component.span);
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
    );
    push(
      state,
      `if (__oe_cursorOwned && __oe_claimCursor.node !== null) throw ${claimError(state, 'extra node at /', component.span)};`,
    );
    emitPhase2Steps(state, phase2);
    emitClaimActivationCapture(state, activationSteps);
    state.indent -= 1;
    emitClaimOwnerFinally(state);
    emitClaimActivationDrain(state, activationSteps);
    if (state.retainBody)
      push(state, `${state.helpers.use('endInstancePass')}(${MOUNT_HOST}.instance);`);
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
    emitPhase2Steps(state, phase2);
    if (state.retainBody)
      push(state, `${state.helpers.use('endInstancePass')}(${MOUNT_HOST}.instance);`);
    push(state, `return ${rootAdoptedVar};`);
  }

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
  if (state.requiredBindings.size > 0) {
    prologue.push(
      `  const ${INTERNAL_PREFIX}requireBinding = (name) => { const value = ${MOUNT_HOST}.bindings[name]; if (value === undefined) throw new Error("OEIR_LEAF_MISSING_VALUE: " + name); return value; };`,
    );
    for (const binding of [...state.requiredBindings].sort()) {
      prologue.push(
        `  const ${binding} = ${INTERNAL_PREFIX}requireBinding(${JSON.stringify(binding)});`,
      );
    }
  }
  // `16b-LC` option 1a: the claim is a NEW connection, so the retained connect
  // callbacks are replayed here on the fresh per-connection scope before any
  // claim work. No setup is repeated (the callbacks come from the retained
  // instance record) and the probe is absent on the hook-free bytes path.
  if (connectReplaySource !== null) {
    for (const line of emitLifecycleReplay(connectReplaySource)) prologue.push(line);
  }
  if (connectEnvReplaySource !== null) {
    for (const line of emitLifecycleEnvReplay(connectEnvReplaySource)) prologue.push(line);
  }
  for (const line of compactClaimPrologueLines(state)) prologue.push(line);
  if (state.requiredBindings.has('Math')) avoidShadowedListMinimum(state);
  const shift = fragmentLineCount(prologue);
  return {
    lines: [...prologue, ...state.lines, '}', ''],
    usesPropSelector: state.usesPropSelector,
    diagnostics: [],
    segments: state.segments.map((segment) => ({
      ...segment,
      generatedLine: segment.generatedLine + shift,
    })),
    placements: state.placements.map((placement) => ({
      ...placement,
      generatedLine: placement.generatedLine + shift,
    })),
  };
}

export { CLAIM_ACTIVATION } from './claim-cursor.ts';
