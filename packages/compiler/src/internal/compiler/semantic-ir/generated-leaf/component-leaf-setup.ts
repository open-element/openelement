/**
 * The LEAF instance body's retained setup factory (`<Name>__setup`): the
 * disposer scheduler and connect records for a retained hostless child.
 *
 * Split out of `component-emission.ts` (Alpha18 wave 5) as a verbatim move. The
 * factory body, previously an inline `if (leafSetup)` block that early-returned
 * the whole `EmittedComponent`, now returns its emitted fragments (or the state
 * diagnostics on refusal); the caller maps a refusal to the same empty result.
 */

import {
  INTERNAL_PREFIX,
  MOUNT_HOST,
  MOUNT_PROPS,
  diag,
  type EmitState,
  fragmentLineCount,
  isPropsRead,
  push,
  pushParts,
} from './emission.ts';
import { authoredNameCollision } from '../generated-names.ts';
import {
  ERROR_HANDLER_PROPERTY,
  GENERATED_CONTEXT_SCOPE_RECORD,
  GENERATED_ROOT_CONNECT_ENV_RECORD,
  GENERATED_ROOT_CONNECT_RECORD,
  LEAF_SETUP_SUFFIX,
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
} from './setup-emission.ts';
import {
  type ComponentSetupInputs,
  type ComponentSetupOutput,
  emitDisposeHook,
  emitSetupSteps,
  prepareDisposeHooks,
  setupOrder,
} from './component-setup.ts';

/** Decide whether a LEAF instance body needs its retained factory. */
export function planLeafSetup(inputs: ComponentSetupInputs): { leafSetup: boolean } {
  const { component, state, localLines, admittedHooks } = inputs;
  const leafSetup =
    state.leafBody &&
    (localLines.length > 0 || admittedHooks.length > 0 || componentUsesContextIntrinsic(component));
  return { leafSetup };
}

/** Emit the LEAF `<Name>__setup(owner, props, host)` retained factory. */
export function emitLeafSetupFactory(inputs: ComponentSetupInputs): ComponentSetupOutput {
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
  } = inputs;
  // Belt mirroring the root factory: the alias names are compiler-owned and
  // an authored identifier cannot carry the `__oe_` prefix; refusing here
  // keeps a model that bypassed both from emitting a duplicate declaration.
  // S4-02: the collision rule itself is the one `generated-names.ts` primitive.
  const fixedNames: readonly string[] = [
    ROOT_SETUP_RECORD,
    ROOT_SETUP_REQUIRE,
    GENERATED_ROOT_CONNECT_RECORD,
  ];
  const authoredNames = [component.name, ...component.resources.map((resource) => resource.name)];
  const collision = authoredNameCollision(fixedNames, authoredNames);
  if (collision !== undefined) {
    diag(
      state,
      'OEIR_LEAF_INVALID_ARTIFACT',
      `the leaf instance setup name '${collision}' collides with an authored identifier`,
      component.span,
    );
  } else if (propsName !== null && localLines.some((line) => line.name === propsName)) {
    diag(
      state,
      'OEIR_LEAF_INVALID_BINDING',
      `the leaf setup local collides with the props parameter '${String(propsName)}'`,
      component.span,
    );
  }
  if (state.diagnostics.length > 0)
    return { diagnostics: state.diagnostics, lines: [], segments: [], placements: [] };
  const setupReadsProps =
    [...localLines, ...conditions].some((line) =>
      (line.record?.reads ?? []).some((read) => isPropsRead(read, propsName)),
    ) ||
    admittedHooks.some((hook) => hook.record.reads.some((read) => isPropsRead(read, propsName))) ||
    // `16b-CTX`: the provider THUNKS and the consumer TOKENS also live in the
    // retained factory, so either reading props needs the same alias. Without
    // this the emitted factory references an undeclared `props` (a runtime
    // ReferenceError on the first connect).
    component.contextProviders.some((provider) =>
      [records.get(provider.token.id), records.get(provider.value.id)].some((record) =>
        (record?.reads ?? []).some((read) => isPropsRead(read, propsName)),
      ),
    ) ||
    component.resources.some(
      (resource) =>
        resource.kind === 'context' &&
        (records
          .get(resource.expression?.id ?? '')
          ?.reads.some((read) => isPropsRead(read, propsName)) ??
          false),
    );
  const setupPrologue: string[] = [
    `function ${component.name}${LEAF_SETUP_SUFFIX}(${INTERNAL_PREFIX}owner, ${MOUNT_PROPS}, ${MOUNT_HOST}) {`,
  ];
  if (setupReadsProps && propsName !== null) {
    // The retaining site passes the per-read props record it built for the
    // reference; setup snapshots its getter VALUES once. This is the same
    // accepted ADR-0173 setup-once limitation the root factory has.
    setupPrologue.push(`  const ${propsName} = ${MOUNT_PROPS};`);
  }
  const setupState: EmitState = {
    ...state,
    lines: [],
    physicalLine: 0,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
  };
  // `16b-CTX`: a hostless component owns a CHILD of the anchor scope, so its
  // providers are invisible to its siblings and visible to its subtree. Same
  // ordering as the root factory: the provider publishes before a consumer of
  // the SAME component resolves.
  emitPropsPattern(setupState);
  emitContextScopeDeclaration(setupState, component, true);
  emitContextProviders(setupState, component.contextProviders, records);
  const lateDisposeHooks = emitSetupSteps(
    setupState,
    withSetupConditions(localLines, conditions).map((line) => ({
      order: setupOrder(line.span),
      emit: () =>
        line.kind === 'setup-condition'
          ? emitSetupCondition(setupState, line)
          : emitSetupBinding(setupState, line),
    })),
    disposeHooks,
  );
  // `16b-LC` nested/hostless depth-1: the connect callbacks are RECORDED in
  // the same retained setup record the locals use; the child mount/claim
  // prologue replays them on its per-projection scope. `onDispose` registers
  // on the retained instance owner, so the ledger's structural release /
  // owner teardown cascades it exactly once (LIFO, first-error rule). The env
  // form mirrors the root factory: its own retained record, and a wrapper
  // that reads the retained owner's signal at teardown.
  if (connectHooks.some((hook) => !hook.receivesEnv)) {
    push(setupState, `const ${GENERATED_ROOT_CONNECT_RECORD} = [];`);
  }
  for (const hook of connectHooks) {
    if (hook.receivesEnv) continue;
    pushParts(
      setupState,
      [`${GENERATED_ROOT_CONNECT_RECORD}.push((`, { record: hook.record }, '));'],
      hook.span,
    );
  }
  if (connectHooks.some((hook) => hook.receivesEnv)) {
    push(setupState, `const ${GENERATED_ROOT_CONNECT_ENV_RECORD} = [];`);
  }
  for (const hook of connectHooks) {
    if (!hook.receivesEnv) continue;
    pushParts(
      setupState,
      [`${GENERATED_ROOT_CONNECT_ENV_RECORD}.push((`, { record: hook.record }, '));'],
      hook.span,
    );
  }
  prepareDisposeHooks(setupState, lateDisposeHooks);
  for (const hook of lateDisposeHooks) emitDisposeHook(setupState, hook);
  for (const hook of changeHooks) {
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
    // `16b-EB`: same registration shape as the root factory. The child's setup
    // host carries the channel because the retaining reference site forwarded
    // it (see `childErrorBoundaryField`), so both the handler list and the
    // update-phase sink belong to the ONE enclosing generated element.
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
  const setupFields = localLines.map((line) => line.name);
  if (componentUsesContextIntrinsic(component)) {
    setupFields.push(GENERATED_CONTEXT_SCOPE_RECORD);
  }
  if (connectHooks.some((hook) => !hook.receivesEnv)) {
    setupFields.push(GENERATED_ROOT_CONNECT_RECORD);
  }
  if (connectHooks.some((hook) => hook.receivesEnv)) {
    setupFields.push(GENERATED_ROOT_CONNECT_ENV_RECORD);
  }
  const setupReturn =
    setupFields.length === 0 ? '  return {};' : `  return { ${setupFields.join(', ')} };`;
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
