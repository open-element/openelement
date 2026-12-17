/**
 * The LEAF instance body's retained setup factory (`<Name>__setup`): the
 * disposer scheduler and connect records for a retained hostless child.
 */

import { INTERNAL_PREFIX, MOUNT_HOST, MOUNT_PROPS } from './emission-names.ts';
import { diag } from './emission-text.ts';
import { type EmitState } from './emission-state.ts';
import { authoredNameCollision } from '../generated-names.ts';
import { GENERATED_ROOT_CONNECT_RECORD } from './instance-records.ts';
import {
  LEAF_SETUP_SUFFIX,
  ROOT_SETUP_RECORD,
  ROOT_SETUP_REQUIRE,
} from './instance-setup-contract.ts';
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
} from './setup-emission.ts';
import {
  type ComponentSetupInputs,
  type ComponentSetupOutput,
  emitSetupSteps,
  finishSetup,
  setupOrder,
  setupReadsProps,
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
  const { component, state, records, propsName, localLines, conditions, disposeHooks } = inputs;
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
  const setupPrologue: string[] = [
    `function ${component.name}${LEAF_SETUP_SUFFIX}(${INTERNAL_PREFIX}owner, ${MOUNT_PROPS}, ${MOUNT_HOST}) {`,
  ];
  if (propsName !== null && setupReadsProps(inputs)) {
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
  return finishSetup(
    inputs,
    setupState,
    setupPrologue,
    localLines.map((line) => line.name),
    lateDisposeHooks,
  );
}
