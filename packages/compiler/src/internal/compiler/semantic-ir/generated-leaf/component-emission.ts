/**
 * Compose the generated entry points for each component.
 *
 * `emitComponent` is the component chunk's orchestration: it builds the one
 * `EmitState`, validates the authored identifiers and text boundaries, resolves
 * the retained owner tree (hooks + context), plans and emits the retained setup
 * factories, emits the mount body, and hands the tail to the assembly step.
 * The concern-specific siblings (Alpha18 wave 5) own the mechanisms:
 *
 * - `component-setup.ts` / `component-leaf-setup.ts` — the root and leaf
 *   retained setup factories and their disposer scheduler;
 * - `component-assembly.ts` — the module-level mount prologue/recipe factory,
 *   the claim and SSR phases, the chunk offsets and the `EmittedComponent`
 *   result.
 *
 * The split is a verbatim move: every emitted line, source-map segment,
 * placement and diagnostic is identical, and the byte-identity corpus gate
 * covers the emitted-element families.
 */

import type { EmissionHelpers } from './runtime-imports.ts';
import { type EmissionSegment } from '../../semantic-core/source-map.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type EmitState,
  type ExpressionPlacement,
  type LeafEmissionContext,
  type RetentionPlan,
  IDENTIFIER_PATTERN,
  toIrSpan,
  MOUNT_HOST,
  MOUNT_PROPS,
  MOUNT_SCOPE,
  TRANSACTION_VAR,
  INTERNAL_PREFIX,
  diag,
  push,
  declareReads,
  recordFor,
} from './emission.ts';
import {
  componentProjectsChildren,
  componentClaimable,
  textSlotOrdinals,
  assertTextBoundaryContext,
  staticElementDirectory,
  emissionNodes,
} from './structure.ts';
import {
  componentUsesContextIntrinsic,
  type AdmittedLifecycleHook,
  emitSetupAlias,
  ROOT_SETUP_HOST_PROPERTY,
  LEAF_SETUP_HOST_PROPERTY,
  emitJoinTransaction,
} from './instance-emission.ts';
import {
  emitRecipes,
  emitMountedDirectory,
  type SinkEntry,
  emitNode,
  appendSinkToArray,
} from './mount-emission.ts';
import { collectComponentLocals } from './resource-locals.ts';
import { emitUnretainedSetup, setupConditions } from './setup-emission.ts';
import { type EmittedComponent, assembleComponent } from './component-assembly.ts';
import {
  type ComponentSetupInputs,
  emitRootSetupFactory,
  planRootSetup,
} from './component-setup.ts';
import { emitLeafSetupFactory, planLeafSetup } from './component-leaf-setup.ts';

export function emitComponent(
  file: string,
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  /** The ONE per-emission module context (see `EmitState.emission`). */
  emission: LeafEmissionContext,
  sharedClaimCursor: boolean,
  rootInstance: string | undefined,
  retention: RetentionPlan | null,
  claimStyleLinkPrefix: boolean,
  lightRoot: boolean,
  crossModuleChildren: boolean,
  helpers: EmissionHelpers,
  /**
   * A18-06 increment B: this module is a CROSS-MODULE recipe child, so every
   * component's own `signal`/`computed` resources are created per projection
   * inside its own mount/claim/SSR phase (no shell instance, no setup record).
   * False for every island/leaf module: their binding resources are created by
   * the retained root factory or supplied through `host.bindings`, exactly as
   * before.
   */
  projectionOwnState = false,
  /**
   * The expression the ELEMENT ROOT component's SSR producer binds its props
   * parameter to, or null for the raw caller record. Non-root components always
   * receive null.
   */
  ssrPropsSource: string | null = null,
  omitSsr = false,
): EmittedComponent {
  const propsName = component.propsParam;
  const projectsChildren = componentProjectsChildren(component);
  const declaredRecipeIds = new Set<string>();
  const recipeNames = new Set<string>();
  for (const resource of component.resources) {
    if (resource.recipeId === null) continue;
    declaredRecipeIds.add(resource.recipeId);
    recipeNames.add(resource.name);
  }
  // B2/A18-06: an imported tag is claimable on the same terms as a module-local
  // reference, so the claimability walk must see the emission's resolved
  // targets. The caller hands the emission context in, so one lookup answers it
  // — no second table.
  const externalTargets = emission.externalComponents?.byName;
  const claimable = componentClaimable(component, {
    componentByName,
    stack: new Set(),
    ...(externalTargets === undefined ? {} : { externalComponents: externalTargets }),
  });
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
    declaredRecipeIds,
    recipeNames,
    recipeVars: new Map(),
    entryNames: new Set(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: projectsChildren ? `${INTERNAL_PREFIX}childrenRecipe` : null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: null,
    directorySource: `${file}#${component.name}`,
    claimCursorShared: false,
    claimStyleLinkPrefix: false,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: claimable,
    emitTextBoundaries: claimable,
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
  if (claimable && !assertTextBoundaryContext(state, component.roots)) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  if (
    propsName !== null &&
    (!IDENTIFIER_PATTERN.test(propsName) || propsName.startsWith(INTERNAL_PREFIX))
  ) {
    diag(state, 'OEIR_LEAF_INVALID_BINDING', `props parameter '${propsName}' is not usable`, {
      file,
      start: 0,
      end: 0,
      line: 1,
      column: 1,
    });
  }
  // A18-06 increment B: the resource classification is ONE shared pass, so the
  // mount and claim bodies can never disagree about which resource is a local
  // capture and which is a host-binding demand.
  const localLines = collectComponentLocals(state, component, records, { projectionOwnState });
  const conditions = setupConditions(state, records);
  if (state.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  if (!IDENTIFIER_PATTERN.test(component.name) || component.name.startsWith(INTERNAL_PREFIX)) {
    diag(
      state,
      'OEIR_LEAF_INVALID_COMPONENT',
      `component '${component.name}' is not usable`,
      component.span,
    );
    return {
      lines: [],
      diagnostics: state.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }

  // `16b-LC` nested/hostless depth-1: the frontend admits the intrinsics
  // MODULE-WIDE; THIS emitter owns placement. One callback is an ordinary
  // lowered expression classified against the SAME state the setup locals use:
  // a setup local is a closure capture, `props` stays the live frozen props
  // record, builtin globals stay direct. A read the retained setup scope cannot
  // satisfy (host binding) keeps the existing `UNBOUND_BINDING` identity: the
  // read is declared, the module gate refuses, and no factory is emitted with a
  // name it cannot receive.
  //
  // A callback is carried by exactly two body shapes:
  //   - the generated element ROOT setup (unchanged bytes), or
  //   - a DEPTH-1 retained hostless child setup body (`leafBody` plus the same
  //     component marked a setup body by the retention plan).
  // Depth>=2, a reusable JSX/list body and a non-retained target have no
  // connection/disposal owner; they fail closed at the AUTHORED span instead of
  // silently dropping the author's work.
  // ADR-0183 D-4: the ROOT's `signal`/`computed` resources are CREATED by the
  // retained setup factory (`__oe_rootInstance`) and returned in its record, so
  // they are that factory's sibling locals rather than a demand on the shell.
  // A lifecycle hook carried by the SAME factory therefore reads them as
  // closure captures.
  //
  // This set is load-bearing, not an optimisation: the resource loop above has
  // already put every signal name in `state.hostBindings` (mount/claim resolve
  // them through the retained bindings record, which is correct for those
  // bodies), so without it `hookReadsHostBinding` classified the hook's read as
  // a host binding and the gate below skipped the callback SILENTLY — no
  // diagnostic, no emitted hook. A hook that read a root signal was therefore
  // dead code with a green build. The mount/claim bodies keep their own
  // `declareReads` calls and still declare the binding, so the two phases stay
  // one fact with two legitimate carriers.
  const rootBindingResources =
    rootInstance === component.name
      ? component.resources.filter(
          (resource) =>
            (resource.kind === 'signal' || resource.kind === 'computed') &&
            resource.expression !== null,
        )
      : [];
  const rootBindingNames = new Set(rootBindingResources.map((resource) => resource.name));
  const rootSetupCaptures = rootBindingNames;
  // The SAME fact `declareReads` just recorded: a read it turned into a host
  // binding cannot be satisfied by the retained setup factory (no bindings
  // channel there), so the hook is NOT admitted here and the module gate keeps
  // the existing `UNBOUND_BINDING` identity. Imports/module globals/local setup
  // reads are declared as their normal scope and stay admitted exactly as the
  // root hooks were before this slice.
  const hookReadsHostBinding = (record: LoweredExpressionRecord): boolean =>
    record.reads.some(
      (read) =>
        !rootSetupCaptures.has(read.name) &&
        !rootSetupCaptures.has(read.binding.name) &&
        (state.hostBindings.has(read.name) ||
          state.hostBindings.has(read.binding.name) ||
          state.requiredBindings.has(read.name) ||
          state.requiredBindings.has(read.binding.name)),
    );
  // `16b-CTX`: a context intrinsic needs an OWNER SCOPE, and this lane's owner
  // scopes exist at exactly two places — the generated element ROOT setup and a
  // DEPTH-1 retained hostless child setup (the same carry rule as the lifecycle
  // hooks, because both are carried by the same retained instance factory).
  // Depth >= 2, a reusable JSX/list body and a non-retained target have no owner
  // scope, so they fail closed at the AUTHORED span instead of emitting a
  // reference to a channel nothing supplied. Depth >= 2 retention is OWED by
  // ADR-0181 and is not implied here.
  const carriedByOwner =
    rootInstance === component.name ||
    (state.leafBody && state.retention?.setupBodies.has(component.name) === true);
  if (componentUsesContextIntrinsic(component) && !carriedByOwner) {
    const span = componentUsesContextIntrinsic(component)
      ? (component.contextProviders[0]?.span ??
        component.resources.find((resource) => resource.kind === 'context')?.span ??
        component.span)
      : component.span;
    diag(
      state,
      'OEIR_LEAF_INVALID_ARTIFACT',
      'a context intrinsic needs an owner scope: context is carried only by the generated element ' +
        'ROOT setup or a RETAINED hostless body setup (any depth, direct hostless references ' +
        'only); recipe/list bodies and a component no retained body references fail closed',
      toIrSpan({ id: 'context', mode: 'setup', span }),
    );
  }

  const admittedHooks: AdmittedLifecycleHook[] = [];
  for (const hook of component.lifecycle) {
    const record = recordFor(state, hook.callback, records);
    // The root setup factory's own signal/computed locals are sibling closure
    // captures for a hook it carries; they are NOT host bindings there. The
    // mount/claim bodies keep demanding them through the bindings record.
    if (record === null || !declareReads(state, record, rootSetupCaptures)) continue;
    if (hookReadsHostBinding(record)) continue;
    const carriedByRoot = rootInstance === component.name;
    const carriedByLeaf =
      state.leafBody && state.retention?.setupBodies.has(component.name) === true;
    if (!carriedByRoot && !carriedByLeaf) {
      diag(
        state,
        'OEIR_LEAF_INVALID_ARTIFACT',
        `the '${hook.kind}' lifecycle hook has no lifecycle owner: nested hooks are carried ` +
          'only by a RETAINED hostless body setup (any depth, direct hostless references only); ' +
          'recipe/list bodies and a component no retained body references fail closed',
        hook.span,
      );
      continue;
    }
    admittedHooks.push({ kind: hook.kind, record, receivesEnv: hook.receivesEnv, span: hook.span });
  }
  if (state.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  const connectHooks = admittedHooks.filter((hook) => hook.kind === 'connect');
  const disposeHooks = admittedHooks.filter((hook) => hook.kind === 'dispose');
  const changeHooks = admittedHooks.filter((hook) => hook.kind === 'property-change');
  const errorHooks = admittedHooks.filter((hook) => hook.kind === 'error');

  // T3 / 16b-LC-1: the ROOT's local snapshots are element-lifetime setup, not
  // per-projection work. They move into one module-local factory the shell's
  // `createInstance` calls once; mount/claim alias the retained record. A
  // non-root component (and a root with no setup snapshot) keeps today's bytes
  // exactly. `generateElementModule` passes the option only for site modules.
  //

  const setupInputs: ComponentSetupInputs = {
    component,
    state,
    records,
    propsName,
    localLines,
    conditions,
    admittedHooks,
    connectHooks,
    disposeHooks,
    changeHooks,
    errorHooks,
    rootBindingResources,
    rootBindingNames,
    rootInstance,
  };
  const { rootSetup, aliasesSetupRecord, hooksOnRoot, providersOnRoot } =
    planRootSetup(setupInputs);

  if ((hooksOnRoot || providersOnRoot) && !rootSetup) {
    // The factory is the ONLY carrier of the admitted hooks, so a setup shape
    // that cannot host the factory fails closed here instead of emitting an
    // instance record without its connect/dispose work. (The same module is
    // also refused by the unchanged binding gate; this diagnostic keeps the
    // drop impossible in the intermediate artifact too. Existing code, no new
    // diagnostic vocabulary.)
    return {
      lines: [],
      diagnostics: [
        ...state.diagnostics,
        {
          severity: 'error',
          code: 'OEIR_LEAF_UNSUPPORTED_BINDING',
          message:
            'the root setup reads a host binding, so the admitted lifecycle hooks and context ' +
            'providers cannot be carried by the retained instance factory; the generated ' +
            'element lane has no binding channel',
          span: { file: '', start: 0, end: 0, line: 1, column: 1 },
          origin: 'module',
        },
      ],
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }

  const rootFactory = rootSetup ? emitRootSetupFactory(setupInputs) : null;
  if (rootFactory !== null && rootFactory.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: rootFactory.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  let setupLines: readonly string[] = rootFactory?.lines ?? [];
  let setupSegments: readonly EmissionSegment[] = rootFactory?.segments ?? [];
  let setupPlacements: readonly ExpressionPlacement[] = rootFactory?.placements ?? [];

  // 16b-LC retained-child: a LEAF instance body evaluates its setup exactly once on the
  // ledger-owned retained scope. The retaining reference site calls this
  // module-local factory inside `retainChildInstance`; the body itself only
  // aliases the returned record (never re-evaluates an initializer and never
  // emits a ledger call). A leaf with neither setup local nor lifecycle hook
  // needs no factory at all; a hook-only depth-1 child DOES need this one
  // factory (it is the only carrier of the retained callbacks — no second
  // lifecycle engine).

  const { leafSetup } = planLeafSetup(setupInputs);
  const leafFactory = leafSetup ? emitLeafSetupFactory(setupInputs) : null;
  if (leafFactory !== null && leafFactory.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: leafFactory.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  if (leafFactory !== null) {
    setupLines = leafFactory.lines;
    setupSegments = leafFactory.segments;
    setupPlacements = leafFactory.placements;
  }

  // 16b-LC retained-child: the ROOT retaining body opens exactly one instance pass before
  // any setup/DOM work; the shell aborts it when mount/claim throws.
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
  push(state, `const ${INTERNAL_PREFIX}nodes = [];`);
  if (rootSetup && aliasesSetupRecord) {
    emitSetupAlias(state, localLines, ROOT_SETUP_HOST_PROPERTY);
  } else if (leafSetup && (localLines.length > 0 || componentUsesContextIntrinsic(component))) {
    emitSetupAlias(state, localLines, LEAF_SETUP_HOST_PROPERTY);
  } else {
    emitUnretainedSetup(state, localLines, conditions);
  }
  emitJoinTransaction(state);
  // One read of the children recipe per mount (M06b2a): every projection site
  // inserts this same recipe value, and dynamic children content refreshes
  // through the recipe body's own subscriptions (never a props re-read here).
  // The check is the documented runtime boundary for a host-supplied root
  // instance: `props.children` may only be a real recipe built with
  // `createRecipe`; a plain value fails coded instead of rendering nothing.
  if (state.childrenRecipeVar !== null) {
    push(state, `const ${state.childrenRecipeVar} = ${MOUNT_PROPS}.children;`);
    push(
      state,
      `if (${state.childrenRecipeVar} == null || typeof ${state.childrenRecipeVar} !== "object" || typeof ${state.childrenRecipeVar}.mount !== "function" || ${state.childrenRecipeVar}.definitionOwner == null) throw new Error("OEIR_LEAF_MISSING_CHILDREN: component '<${component.name}>' projects props.children but the mounted instance was given no children recipe");`,
    );
  }
  // Reusable JSX values (M06b1a-2): recipes are declared before the roots so
  // every insertion site — including one inside another recipe body — can
  // reference them.
  emitRecipes(state, file, records);
  if (state.diagnostics.length > 0) {
    return {
      lines: [],
      diagnostics: state.diagnostics,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      rootInstanceFactory: null,
      segments: [],
      placements: [],
    };
  }
  const rootDirectory = state.emitDirectoryMarkers ? staticElementDirectory(component.roots) : null;
  if (rootDirectory !== null) {
    emitMountedDirectory(state, rootDirectory, records, {
      kind: 'array',
      name: `${INTERNAL_PREFIX}nodes`,
    });
  } else {
    for (const root of emissionNodes(state, component.roots)) {
      const sink: SinkEntry[] = [];
      emitNode(state, root, sink, records);
      appendSinkToArray(state, sink, `${INTERNAL_PREFIX}nodes`);
    }
  }
  if (state.retainBody)
    push(state, `${state.helpers.use('endInstancePass')}(${MOUNT_HOST}.instance);`);
  push(state, `return ${INTERNAL_PREFIX}nodes;`);

  return assembleComponent({
    file,
    component,
    state,
    records,
    componentByName,
    propsName,
    ssrPropsSource,
    omitSsr,
    rootDirectory,
    lightRoot,
    rootInstance,
    retention,
    sharedClaimCursor,
    claimStyleLinkPrefix,
    crossModuleChildren,
    projectionOwnState,
    rootSetup,
    aliasesSetupRecord,
    connectHooks,
    setupLines,
    setupSegments,
    setupPlacements,
  });
}
