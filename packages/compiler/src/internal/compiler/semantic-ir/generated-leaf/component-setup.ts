/**
 * The ROOT retained instance setup factory (`__oe_rootInstance`), its disposer
 * scheduler and the shared planning decisions.
 */

import type {
  FunctionModelComponent,
  FunctionModelResource,
} from '../../semantic-core/function-frontend.ts';
import type { IrDiagnostic } from '../types.ts';
import { authoredNameCollision } from '../generated-names.ts';
import type { EmissionSegment } from '../../semantic-core/source-map.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { INTERNAL_PREFIX, MOUNT_HOST, MOUNT_PROPS } from './emission-names.ts';
import { diag, fragmentLineCount, shiftGeneratedLines, push, pushParts } from './emission-text.ts';
import { type EmitState, type ExpressionPlacement } from './emission-state.ts';
import { declareReads, isPropsRead, recordFor } from './emission-dependencies.ts';
import { type AdmittedLifecycleHook } from './instance-replay.ts';
import { type SetupLocal } from './instance-retention.ts';
import {
  GENERATED_CONTEXT_SCOPE_RECORD,
  HOST_ELEMENT_PROPERTY,
  STATES_PROPERTY,
  TEARDOWN_SIGNAL_VAR,
  GENERATED_ROOT_CONNECT_ENV_RECORD,
  GENERATED_ROOT_CONNECT_RECORD,
  GENERATED_ROOT_INSTANCE_NAME,
  ERROR_HANDLER_PROPERTY,
  PROPERTY_CHANGE_PROPERTY,
} from './instance-records.ts';
import { ROOT_SETUP_RECORD, ROOT_SETUP_REQUIRE } from './instance-setup-contract.ts';
import {
  componentUsesContextIntrinsic,
  emitContextProviders,
  emitContextScopeDeclaration,
} from './instance-context-emission.ts';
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

function emitDisposeHook(state: EmitState, hook: AdmittedLifecycleHook): void {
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

function prepareDisposeHooks(state: EmitState, hooks: readonly AdmittedLifecycleHook[]): void {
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
  const readsHost = (record?: LoweredExpressionRecord | null) =>
    (record?.reads ?? []).some(
      (read) =>
        !rootBindingNames.has(read.name) &&
        !rootBindingNames.has(read.binding.name) &&
        (state.hostBindings.has(read.name) ||
          state.hostBindings.has(read.binding.name) ||
          state.requiredBindings.has(read.name) ||
          state.requiredBindings.has(read.binding.name)),
    );
  const setupReadsHostBinding =
    readsHost(inputs.records.get(component.propsPattern?.expression?.id ?? '')) ||
    [...localLines, ...inputs.conditions].some((line) => readsHost(line.record));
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

/** Provider thunks and consumer tokens also run inside the retained factory.
 * Only roots contribute binding resources (ADR-0183 D-4). */
export function setupReadsProps(inputs: ComponentSetupInputs): boolean {
  const { component, records, rootBindingResources, localLines, conditions, admittedHooks } =
    inputs;
  const readsProps = (record: LoweredExpressionRecord | undefined | null) =>
    record?.reads.some(isPropsRead);
  const resourceReadsProps = (resource: FunctionModelResource) =>
    readsProps(records.get(resource.expression?.id ?? ''));
  return (
    rootBindingResources.some(resourceReadsProps) ||
    localLines.some((line) => readsProps(line.record)) ||
    conditions.some((line) => readsProps(line.record)) ||
    admittedHooks.some((hook) => readsProps(hook.record)) ||
    component.contextProviders.some(
      ({ token, value }) => readsProps(records.get(token.id)) || readsProps(records.get(value.id)),
    ) ||
    component.resources.some(
      (resource) => resource.kind === 'context' && resourceReadsProps(resource),
    )
  );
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
    disposeHooks,
    rootBindingResources,
  } = inputs;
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
  const setupPrologue: string[] = [
    `function ${GENERATED_ROOT_INSTANCE_NAME}(${INTERNAL_PREFIX}owner, ${MOUNT_HOST}) {`,
  ];
  if (propsName !== null && setupReadsProps(inputs)) {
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
  // Merge locals and resources by source position so initializers see earlier bindings.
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
  const fields = factoryDecls.flatMap(({ name }) => (name === undefined ? [] : [name]));
  return finishSetup(inputs, setupState, setupPrologue, fields, lateDisposeHooks);
}

/** Both factories retain connect callbacks for replay and register disposal on the owner. */
export function finishSetup(
  { component, connectHooks, changeHooks, errorHooks }: ComponentSetupInputs,
  setupState: EmitState,
  setupPrologue: readonly string[],
  recordFields: string[],
  lateDisposeHooks: readonly AdmittedLifecycleHook[],
): ComponentSetupOutput {
  if (componentUsesContextIntrinsic(component)) recordFields.push(GENERATED_CONTEXT_SCOPE_RECORD);
  // Keep zero-argument and environment callbacks separate, in authored order per channel.
  for (const [env, field] of [
    [false, GENERATED_ROOT_CONNECT_RECORD],
    [true, GENERATED_ROOT_CONNECT_ENV_RECORD],
  ] as const) {
    let declared = false;
    for (const hook of connectHooks) {
      if (hook.receivesEnv !== env) continue;
      if (!declared) {
        push(setupState, `const ${field} = [];`);
        recordFields.push(field);
        declared = true;
      }
      pushParts(
        setupState,
        hook.wrapsEffect === true
          ? [`${field}.push(() => (`, { record: hook.record }, '));']
          : [`${field}.push((`, { record: hook.record }, '));'],
        hook.span,
      );
    }
  }
  prepareDisposeHooks(setupState, lateDisposeHooks);
  for (const hook of lateDisposeHooks) emitDisposeHook(setupState, hook);
  // The shell provides these optional channels and owns listener teardown.
  for (const [hooks, field] of [
    [changeHooks, PROPERTY_CHANGE_PROPERTY],
    [errorHooks, ERROR_HANDLER_PROPERTY],
  ] as const) {
    for (const hook of hooks) {
      pushParts(
        setupState,
        [
          `if (${MOUNT_HOST}.${field} !== ${setupState.helpers.global('undefined')}) ${MOUNT_HOST}.${field}((`,
          { record: hook.record },
          '));',
        ],
        hook.span,
      );
    }
  }
  const setupReturn =
    recordFields.length === 0 ? '  return {};' : `  return { ${recordFields.join(', ')} };`;
  const setupLines = [
    ...setupPrologue,
    ...setupState.lines,
    setupReturn,
    component.propsPattern?.expression ? '}}' : '}',
    '',
  ];
  const setupShift = fragmentLineCount(setupPrologue);
  const setupSegments = shiftGeneratedLines(setupState.segments, setupShift);
  const setupPlacements = shiftGeneratedLines(setupState.placements, setupShift);
  return {
    diagnostics: setupState.diagnostics,
    lines: setupLines,
    segments: setupSegments,
    placements: setupPlacements,
  };
}
