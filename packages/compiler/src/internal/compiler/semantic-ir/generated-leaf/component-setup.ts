/**
 * The ROOT retained instance setup factory (`__oe_rootInstance`), its disposer
 * scheduler and the shared planning decisions.
 *
 * Split out of `component-emission.ts` (Alpha18 wave 5) as a verbatim move. The
 * factory body, previously an inline `if (rootSetup)` block that early-returned
 * the whole `EmittedComponent`, now returns its emitted fragments (or the state
 * diagnostics on refusal); the caller maps a refusal to the same empty result.
 */

import type {
  FunctionModelComponent,
  FunctionModelResource,
} from '../../semantic-core/function-frontend.ts';
import type { IrDiagnostic } from '../types.ts';
import { authoredNameCollision } from '../generated-names.ts';
import type { EmissionSegment } from '../../semantic-core/source-map.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  INTERNAL_PREFIX,
  MOUNT_HOST,
  MOUNT_PROPS,
  diag,
  type EmitState,
  type ExpressionPlacement,
  declareReads,
  fragmentLineCount,
  isPropsRead,
  push,
  pushParts,
  recordFor,
} from './emission.ts';
import {
  type AdmittedLifecycleHook,
  type SetupLocal,
  GENERATED_CONTEXT_SCOPE_RECORD,
  HOST_ELEMENT_PROPERTY,
  STATES_PROPERTY,
  TEARDOWN_SIGNAL_VAR,
  GENERATED_ROOT_CONNECT_ENV_RECORD,
  GENERATED_ROOT_CONNECT_RECORD,
  GENERATED_ROOT_INSTANCE_NAME,
  ERROR_HANDLER_PROPERTY,
  PROPERTY_CHANGE_PROPERTY,
  ROOT_SETUP_RECORD,
  ROOT_SETUP_REQUIRE,
  componentUsesContextIntrinsic,
  emitContextProviders,
  emitContextScopeDeclaration,
} from './instance-emission.ts';
import {
  emitPropsPattern,
  emitSetupBinding,
  emitSetupCondition,
  withSetupConditions,
  type SetupCondition,
} from './setup-emission.ts';

/** One retained-setup declaration in authored order (a local or a binding resource). */
interface SetupFactoryStep {
  readonly order: number;
  readonly emit: () => void;
}

/** The shared facts of the root/leaf setup decision and factory emission. */
export interface ComponentSetupInputs {
  readonly component: FunctionModelComponent;
  readonly state: EmitState;
  readonly records: ReadonlyMap<string, LoweredExpressionRecord>;
  readonly propsName: string | null;
  readonly localLines: readonly SetupLocal[];
  readonly conditions: readonly SetupCondition[];
  readonly admittedHooks: readonly AdmittedLifecycleHook[];
  readonly connectHooks: readonly AdmittedLifecycleHook[];
  readonly disposeHooks: readonly AdmittedLifecycleHook[];
  readonly changeHooks: readonly AdmittedLifecycleHook[];
  readonly errorHooks: readonly AdmittedLifecycleHook[];
  readonly rootBindingResources: readonly FunctionModelResource[];
  readonly rootBindingNames: ReadonlySet<string>;
  readonly rootInstance: string | undefined;
}

/** The ROOT factory decision: whether it exists and what the body aliases. */
export interface RootSetupPlan {
  readonly rootSetup: boolean;
  readonly aliasesSetupRecord: boolean;
  readonly hooksOnRoot: boolean;
  readonly providersOnRoot: boolean;
}

/** One factory's emitted fragments, or the diagnostics that refused it. */
export interface ComponentSetupOutput {
  readonly diagnostics: readonly IrDiagnostic[];
  readonly lines: readonly string[];
  readonly segments: readonly EmissionSegment[];
  readonly placements: readonly ExpressionPlacement[];
}

export function emitDisposeHook(state: EmitState, hook: AdmittedLifecycleHook): void {
  if (hook.receivesEnv) {
    pushParts(
      state,
      [
        `${INTERNAL_PREFIX}owner.add(() => (`,
        { record: hook.record },
        `)({ host: ${MOUNT_HOST}.${HOST_ELEMENT_PROPERTY}, signal: ${TEARDOWN_SIGNAL_VAR}, states: ${MOUNT_HOST}.${STATES_PROPERTY} }));`,
      ],
      hook.span,
    );
    return;
  }
  pushParts(state, [`${INTERNAL_PREFIX}owner.add((`, { record: hook.record }, '));'], hook.span);
}

export function prepareDisposeHooks(
  state: EmitState,
  hooks: readonly AdmittedLifecycleHook[],
): void {
  if (hooks.some((hook) => hook.receivesEnv)) {
    push(state, `const ${TEARDOWN_SIGNAL_VAR} = ${INTERNAL_PREFIX}owner.signal;`);
  }
}

export function setupOrder(span: { readonly line: number; readonly column: number }): number {
  return span.line * 100_000 + span.column;
}

/** Register a disposer before any later initializer that might throw. */
export function emitSetupSteps(
  state: EmitState,
  declarations: readonly SetupFactoryStep[],
  hooks: readonly AdmittedLifecycleHook[],
): readonly AdmittedLifecycleHook[] {
  const last = declarations.at(-1);
  if (last === undefined || hooks.every((hook) => setupOrder(hook.span) >= last.order)) {
    for (const declaration of declarations) declaration.emit();
    return hooks;
  }
  prepareDisposeHooks(state, hooks);
  const steps = [
    ...declarations,
    ...hooks.map((hook) => ({
      order: setupOrder(hook.span),
      emit: () => emitDisposeHook(state, hook),
    })),
  ];
  steps.sort((left, right) => left.order - right.order);
  for (const step of steps) step.emit();
  return [];
}

/** Decide the ROOT's factory shape from the admitted hooks and setup locals. */
export function planRootSetup(inputs: ComponentSetupInputs): RootSetupPlan {
  const { component, state, localLines, admittedHooks, rootBindingResources, rootBindingNames } =
    inputs;
  const rootInstance = inputs.rootInstance;
  // A root setup that reads a HOST BINDING cannot be evaluated by the instance
  // factory: the shell's `instanceHostFor` carries props/propsChanged only (no
  // bindings record) and T3 adds no binding channel. The lane's unchanged
  // `UNBOUND_BINDING` gate refuses such a module; keeping `rootSetup` false
  // here preserves the pre-change emitted text instead of writing a factory
  // that references a name it never declares.
  // ADR-0183 D-4: `rootBindingResources`/`rootBindingNames` were computed above
  // (the hook gate consumes them too); the setup-local check below reuses them.
  const setupReadsHostBinding = [...localLines, ...inputs.conditions].some((line) =>
    (line.record?.reads ?? []).some(
      (read) =>
        !rootBindingNames.has(read.name) &&
        !rootBindingNames.has(read.binding.name) &&
        (state.hostBindings.has(read.name) ||
          state.hostBindings.has(read.binding.name) ||
          state.requiredBindings.has(read.name) ||
          state.requiredBindings.has(read.binding.name)),
    ),
  );
  // `16b-CTX`: a provider is element-lifetime setup work exactly like a hook, so
  // it forces the retained factory on the component that owns it.
  const providersOnRoot =
    rootInstance === component.name && componentUsesContextIntrinsic(component);
  const hooksOnRoot = rootInstance === component.name && admittedHooks.length > 0;
  const rootSetup =
    rootInstance === component.name &&
    (localLines.length > 0 || hooksOnRoot || providersOnRoot || rootBindingResources.length > 0) &&
    !setupReadsHostBinding;
  // A component ALIASES the retained record only when the record can satisfy
  // every read the body needs. That is: it has setup locals, or it uses a context
  // intrinsic (whose owner scope the factory carries). A HOOK-only root is the
  // pre-existing shape and keeps its exact bytes, so it falls through.
  const aliasesSetupRecord = localLines.length > 0 || componentUsesContextIntrinsic(component);
  return { rootSetup, aliasesSetupRecord, hooksOnRoot, providersOnRoot };
}

/** Emit the ROOT `__oe_rootInstance(owner, host)` retained factory. */
export function emitRootSetupFactory(inputs: ComponentSetupInputs): ComponentSetupOutput {
  const {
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
  } = inputs;
  // Fail-closed belt: the factory and alias names are compiler-owned fixed
  // names. The `__oe_` prefix refusal above makes an authored collision
  // impossible and `nextName` always emits a counter suffix; refusing here
  // keeps a model that bypassed both from emitting a duplicate declaration.
  // S4-02: the collision rule itself is the one `generated-names.ts` primitive.
  const fixedNames: readonly string[] = [
    GENERATED_ROOT_INSTANCE_NAME,
    GENERATED_ROOT_CONNECT_RECORD,
    ROOT_SETUP_RECORD,
    ROOT_SETUP_REQUIRE,
  ];
  const authoredNames = [component.name, ...component.resources.map((resource) => resource.name)];
  const collision = authoredNameCollision(fixedNames, authoredNames);
  if (collision !== undefined) {
    diag(
      state,
      'OEIR_LEAF_INVALID_ARTIFACT',
      `the root instance setup name '${collision}' collides with an authored identifier`,
      component.span,
    );
  } else if (localLines.some((line) => line.name === propsName)) {
    // A setup local named like the props parameter would emit a duplicate
    // `const` when the factory carries the props alias (B2). Impossible in
    // admitted source; fail closed instead of shipping an unparseable module.
    diag(
      state,
      'OEIR_LEAF_INVALID_BINDING',
      `the root setup local collides with the props parameter '${String(propsName)}'`,
      component.span,
    );
  }
  if (state.diagnostics.length > 0)
    return { diagnostics: state.diagnostics, lines: [], segments: [], placements: [] };
  const setupReadsProps =
    // ADR-0183 D-4: a binding resource's initializer/derivation evaluates
    // INSIDE this factory, so a props read there needs the same alias a setup
    // local's read does.
    rootBindingResources.some((resource) =>
      (records.get(resource.expression?.id ?? '')?.reads ?? []).some((read) =>
        isPropsRead(read, propsName),
      ),
    ) ||
    [...localLines, ...conditions].some((line) =>
      (line.record?.reads ?? []).some((read) => isPropsRead(read, propsName)),
    ) ||
    admittedHooks.some((hook) => hook.record.reads.some((read) => isPropsRead(read, propsName))) ||
    // `16b-CTX`: the PROVIDER thunks also live in the retained factory, so a
    // thunk reading props needs the same alias. Without this the emitted
    // factory references an undeclared `props`.
    component.contextProviders.some((provider) =>
      [records.get(provider.token.id), records.get(provider.value.id)].some((record) =>
        (record?.reads ?? []).some((read) => isPropsRead(read, propsName)),
      ),
    ) ||
    // `16b-CTX`: a consumer's TOKEN is usually an import, but it may read
    // props too, and the consumer declaration itself lives in the factory.
    component.resources.some(
      (resource) =>
        resource.kind === 'context' &&
        (records
          .get(resource.expression?.id ?? '')
          ?.reads.some((read) => isPropsRead(read, propsName)) ??
          false),
    );
  const setupPrologue: string[] = [
    `function ${GENERATED_ROOT_INSTANCE_NAME}(${INTERNAL_PREFIX}owner, ${MOUNT_HOST}) {`,
  ];
  if (setupReadsProps && propsName !== null) {
    // The shell passes the live frozen props record into `createInstance`;
    // the factory snapshots its getters' VALUES once at first connect. That
    // is the accepted ADR-0173 setup-once limitation: a prop seeded after the
    // first connect is not observed by retained setup (mount/claim keep
    // reading the same live record for non-setup reads).
    setupPrologue.push(`  const ${propsName} = ${MOUNT_HOST}.props;`);
  }
  if (component.propsPattern !== undefined) {
    setupPrologue.push(`  const ${MOUNT_PROPS} = ${MOUNT_HOST}.props;`);
  }
  const setupState: EmitState = {
    ...state,
    lines: [],
    physicalLine: 0,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
  };
  // `16b-CTX` ordering: scope, then PROVIDERS, then locals. A component that
  // both provides and consumes must read its OWN value, so the provider has to
  // be published before the consumer declaration resolves. A root provides on
  // the element anchor itself, so its provider also covers every depth-1 child.
  emitPropsPattern(setupState);
  emitContextScopeDeclaration(setupState, component, false);
  emitContextProviders(setupState, component.contextProviders, records);
  // ADR-0183 D-4: the binding resources are created ONCE per element (this
  // factory runs once per retained instance) and returned in the record the
  // shell keeps as `bindings`, so mount/claim resolve them through their
  // existing `host.bindings[name]` prologue.
  //
  // A binding resource and a setup local share ONE authored declaration
  // order: a derived node may read a local snapshot declared above it
  // (`const chrome = strings(props.locale); const label = computed(() => chrome.x)`),
  // which is the shape every site module with shared copy has. Emitting all
  // resources first would put `const label = computed(...)` above the
  // `const chrome = ...` it captures — a TDZ at runtime that no diagnostic
  // would catch. The merge is by authored `span.start`, which is the same
  // order the frontend lowered them in.
  type FactoryDecl = {
    readonly name?: string;
    /** Authored position key: the lane's spans are 1-based line + column. */
    readonly order: number;
    readonly emit: () => void;
  };
  const factoryDecls: FactoryDecl[] = [];
  for (const resource of rootBindingResources) {
    const record = recordFor(setupState, resource.expression!, records);
    if (record === null || !declareReads(setupState, record)) {
      return { diagnostics: state.diagnostics, lines: [], segments: [], placements: [] };
    }
    factoryDecls.push({
      name: resource.name,
      order: setupOrder(resource.span),
      emit: () => {
        pushParts(
          setupState,
          [
            resource.kind === 'computed'
              ? `const ${resource.name} = ${setupState.helpers.use('computed')}(`
              : `const ${resource.name} = ${setupState.helpers.use('signal')}((`,
            { record },
            resource.kind === 'computed' ? ');' : '));',
          ],
          resource.span,
        );
      },
    });
  }
  for (const line of withSetupConditions(localLines, conditions)) {
    factoryDecls.push({
      ...(line.kind === 'setup-condition' ? {} : { name: line.name }),
      order: setupOrder(line.span),
      emit: () =>
        line.kind === 'setup-condition'
          ? emitSetupCondition(setupState, line)
          : emitSetupBinding(setupState, line),
    });
  }
  factoryDecls.sort((left, right) => left.order - right.order);
  const lateDisposeHooks = emitSetupSteps(setupState, factoryDecls, disposeHooks);
  // `16b-LC` option 1a: the connect callbacks are RECORDED, not replayed
  // here. The root mount/claim prologue replays them on the per-connection
  // scope, so "setup runs once" and "the callback runs on every connection"
  // stay separate phases with no second lifecycle engine.
  if (connectHooks.length > 0) {
    const legacyConnectHooks = connectHooks.filter((hook) => !hook.receivesEnv);
    const envConnectHooks = connectHooks.filter((hook) => hook.receivesEnv);
    if (legacyConnectHooks.length > 0) {
      push(setupState, `const ${GENERATED_ROOT_CONNECT_RECORD} = [];`);
    }
    for (const hook of legacyConnectHooks) {
      pushParts(
        setupState,
        [`${GENERATED_ROOT_CONNECT_RECORD}.push((`, { record: hook.record }, '));'],
        hook.span,
      );
    }
    // Env-form callbacks get their OWN retained record: the replay passes the
    // env argument only for this form, so an all-zero-argument module keeps
    // its exact pre-env bytes (see the record constant's comment).
    if (envConnectHooks.length > 0) {
      push(setupState, `const ${GENERATED_ROOT_CONNECT_ENV_RECORD} = [];`);
    }
    for (const hook of envConnectHooks) {
      pushParts(
        setupState,
        [`${GENERATED_ROOT_CONNECT_ENV_RECORD}.push((`, { record: hook.record }, '));'],
        hook.span,
      );
    }
  }
  // `onDispose` registers on the element/island instance owner the shell
  // hands the factory: the existing LifetimeScope teardown cascade owns it
  // (once, after the connection/projection cleanups, LIFO, first-error rule).
  // An env-form callback is wrapped so the owner's own `signal` is read at
  // teardown: `LifetimeScope.dispose` aborts it BEFORE any cleanup runs, so
  // the callback observes an aborted signal. The signal is created here (once
  // per instance) so the abort is teardown-start, not first-callback.
  prepareDisposeHooks(setupState, lateDisposeHooks);
  for (const hook of lateDisposeHooks) emitDisposeHook(setupState, hook);
  for (const hook of changeHooks) {
    // Registration only: the shell owns the listener list, the env it builds
    // and the teardown clearing. The channel check keeps a hand-built
    // descriptor without the runtime property a no-op instead of a crash.
    pushParts(
      setupState,
      [
        `if (${MOUNT_HOST}.${PROPERTY_CHANGE_PROPERTY} !== ${setupState.helpers.global('undefined')}) ${MOUNT_HOST}.${PROPERTY_CHANGE_PROPERTY}((`,
        { record: hook.record },
        '));',
      ],
      hook.span,
    );
  }
  for (const hook of errorHooks) {
    // `16b-EB` registration only. The SHELL owns both capture points (the
    // connect/claim catch it already had, and the update-phase sink below),
    // the env it builds, and the teardown clearing; generated code never calls
    // the callback itself, so there is no second error channel. The callback
    // is handed to the channel verbatim: the shell always calls it with the
    // `{ host, signal, states, error }` env, and a zero-parameter authored
    // callback simply ignores it (same contract as the change channel's
    // event).
    pushParts(
      setupState,
      [
        `if (${MOUNT_HOST}.${ERROR_HANDLER_PROPERTY} !== ${setupState.helpers.global('undefined')}) ${MOUNT_HOST}.${ERROR_HANDLER_PROPERTY}((`,
        { record: hook.record },
        '));',
      ],
      hook.span,
    );
  }
  const recordFields = factoryDecls.flatMap(({ name }) => (name === undefined ? [] : [name]));
  if (componentUsesContextIntrinsic(component)) {
    recordFields.push(GENERATED_CONTEXT_SCOPE_RECORD);
  }
  if (connectHooks.some((hook) => !hook.receivesEnv)) {
    recordFields.push(GENERATED_ROOT_CONNECT_RECORD);
  }
  if (connectHooks.some((hook) => hook.receivesEnv)) {
    recordFields.push(GENERATED_ROOT_CONNECT_ENV_RECORD);
  }
  const setupReturn =
    recordFields.length === 0 ? '  return {};' : `  return { ${recordFields.join(', ')} };`;
  const setupLines = [...setupPrologue, ...setupState.lines, setupReturn, '}', ''];
  const setupShift = fragmentLineCount(setupPrologue);
  const setupSegments = setupState.segments.map((segment) => ({
    ...segment,
    generatedLine: segment.generatedLine + setupShift,
  }));
  const setupPlacements = setupState.placements.map((placement) => ({
    ...placement,
    generatedLine: placement.generatedLine + setupShift,
  }));
  return {
    diagnostics: state.diagnostics,
    lines: setupLines,
    segments: setupSegments,
    placements: setupPlacements,
  };
}
