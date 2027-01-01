/**
 * The per-component entry assembly: the module-level `<Name>__mount` prologue
 * and recipe factory, the claim/SSR phases, the chunk line offsets and the
 * `EmittedComponent` result.
 *
 * Split out of `component-emission.ts` (Alpha18 wave 5) as a verbatim move, so
 * `emitComponent` reads as orchestration: state/validation, the retained setup
 * factories, the mount body, then this tail.
 */

import type { IrDiagnostic } from '../types.ts';
import type { EmissionSegment } from '../../semantic-core/source-map.ts';
import type {
  FunctionModelComponent,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  CLAIM_SUFFIX,
  ERROR_REPORT_PROPERTY,
  INTERNAL_PREFIX,
  MOUNT_HOST,
  MOUNT_PROPS,
  MOUNT_SCOPE,
  MOUNT_SUFFIX,
} from './emission-names.ts';
import { emitHostBindings } from './emission-dependencies.ts';
import { type EmitState, type ExpressionPlacement, type RetentionPlan } from './emission-state.ts';
import { fragmentLineCount, shiftGeneratedLines } from './emission-text.ts';
import { moduleUsesErrorBoundary } from './emission-features.ts';
import {
  type AdmittedLifecycleHook,
  emitLifecycleEnvReplay,
  emitLifecycleReplay,
} from './instance-replay.ts';
import {
  CONTEXT_SCOPE_PROPERTY,
  ERROR_HANDLER_PROPERTY,
  FORM_INTERNALS_PROPERTY,
  GENERATED_ROOT_INSTANCE_NAME,
  HOST_ELEMENT_PROPERTY,
  PROPERTY_CHANGE_PROPERTY,
  STATES_PROPERTY,
} from './instance-records.ts';
import {
  moduleUsesContext,
  moduleUsesFormInternals,
  moduleUsesHostAccess,
  moduleUsesLifecycleEnv,
  moduleUsesPropertyChange,
} from './instance-capabilities.ts';
import { emitClaimFunction } from './claim-emission.ts';
import { emitSsrFunction } from './server-emission.ts';

export interface EmittedComponent {
  readonly lines: string[];
  readonly diagnostics: readonly IrDiagnostic[];
  readonly requiredBindings: readonly string[];
  readonly requiredProps: readonly string[];
  readonly requiresPropsChanged: boolean;
  readonly segments: readonly EmissionSegment[];
  readonly placements: readonly ExpressionPlacement[];
  /** The emitted root setup factory name, or null for a non-root/no-setup chunk. */
  readonly rootInstanceFactory: string | null;
  /** True when the emitted recipe carries the captured claim body. */
  readonly hasClaim?: boolean;
  /**
   * True when this emission wrote the exported `<Name>__ssr` producer. It is
   * the SAME `ssr` decision that appended the lines (null when the component's
   * claim is absent, the tree is outside the producer slice, or `omitSsr`), so
   * consumers read a fact instead of probing the emitted text for
   * `export function <Name>__ssr(`.
   */
  readonly hasSsr?: boolean;
}

/** A late claim/SSR refusal still reports the mount phase's binding requirements. */
export function refusedComponent(
  diagnostics: readonly IrDiagnostic[],
  state?: EmitState,
): EmittedComponent {
  return {
    lines: [],
    diagnostics,
    requiredBindings: state ? [...state.requiredBindings].sort() : [],
    requiredProps: state ? [...state.requiredProps].sort() : [],
    requiresPropsChanged: state?.requiresPropsChanged ?? false,
    rootInstanceFactory: null,
    segments: [],
    placements: [],
  };
}

/** Everything the tail needs from the component's emitted state. */
export interface ComponentAssemblyInputs {
  readonly file: string;
  readonly component: FunctionModelComponent;
  readonly state: EmitState;
  readonly records: ReadonlyMap<string, LoweredExpressionRecord>;
  readonly componentByName: ReadonlyMap<string, FunctionModelComponent>;
  readonly rootDirectory: readonly FunctionModelNode[] | null;
  readonly lightRoot: boolean;
  readonly rootInstance: string | undefined;
  readonly retention: RetentionPlan | null;
  readonly sharedClaimCursor: boolean;
  readonly claimStyleLinkPrefix: boolean;
  readonly crossModuleChildren: boolean;
  readonly projectionOwnState: boolean;
  readonly propsName: string | null;
  readonly ssrPropsSource: string | null;
  readonly omitSsr?: boolean;
  readonly rootSetup: boolean;
  readonly aliasesSetupRecord: boolean;
  readonly connectHooks: readonly AdmittedLifecycleHook[];
  readonly setupLines: readonly string[];
  readonly setupSegments: readonly EmissionSegment[];
  readonly setupPlacements: readonly ExpressionPlacement[];
}

/** The component's emitted fragments plus the phase metadata derived from them. */
export function assembleComponent(inputs: ComponentAssemblyInputs): EmittedComponent {
  const {
    file,
    component,
    state,
    records,
    componentByName,
    rootDirectory,
    lightRoot,
    rootInstance,
    retention,
    sharedClaimCursor,
    claimStyleLinkPrefix,
    crossModuleChildren,
    projectionOwnState,
    propsName,
    ssrPropsSource,
    omitSsr,
    rootSetup,
    aliasesSetupRecord,
    connectHooks,
    setupLines,
    setupSegments,
    setupPlacements,
  } = inputs;
  const sharedPlan = state.sharedBindPlan ?? null;
  const binderLines = [...(sharedPlan?.lines ?? []), ...state.moduleLines];

  // The component body lives in one module-level mount so a component reference
  // and the exported root factory share exactly one emitted body per module.
  const mountPrologue: string[] = [
    `function ${component.name}${MOUNT_SUFFIX}(${MOUNT_SCOPE}, ${MOUNT_PROPS}, ${MOUNT_HOST}) {`,
  ];
  if (propsName !== null) {
    mountPrologue.push(`  const ${propsName} = ${MOUNT_PROPS};`);
    state.requiredProps.add(propsName);
  }
  emitHostBindings(state, mountPrologue);
  // `16b-LC`: the mount is a connection too, so the same retained connect
  // callbacks replay on this fresh per-connection scope. A retained depth-1
  // hostless child reads them from its own setup record (`host.setup`); the
  // root keeps the unchanged `host.bindings` spelling (byte-identical).
  if (connectHooks.some((hook) => !hook.receivesEnv)) {
    for (const line of emitLifecycleReplay(state, rootSetup ? 'bindings' : 'setup')) {
      mountPrologue.push(line);
    }
  }
  if (connectHooks.some((hook) => hook.receivesEnv)) {
    for (const line of emitLifecycleEnvReplay(state, rootSetup ? 'bindings' : 'setup')) {
      mountPrologue.push(line);
    }
  }
  const mountHostVar = `${INTERNAL_PREFIX}mountHost`;
  const factoryLines: string[] = [
    `export function create${component.name}Recipe(${INTERNAL_PREFIX}owner, ${INTERNAL_PREFIX}host) {`,
  ];
  // 16b-LC retained-child: the root retaining body reads the logical instance scope from its
  // host record, so the factory forwards the shell's `instance` field. Only the
  // root component of a retained module changes bytes; every other factory keeps
  // today's literal exactly.
  const forwardedInstance = state.retainBody ? `, instance: ${INTERNAL_PREFIX}host.instance` : '';
  const registry = state.emission.registryField;
  // Env-form callbacks read the owning element from the host record. The shell
  // attaches it; this literal carries it into the mount/claim host the replay
  // prologues read. Guests: modules without the env form keep today's bytes.
  const forwardedHostElement =
    moduleUsesLifecycleEnv(state) || moduleUsesHostAccess(state) || moduleUsesFormInternals(state)
      ? `, ${HOST_ELEMENT_PROPERTY}: ${INTERNAL_PREFIX}host.${HOST_ELEMENT_PROPERTY}, ${STATES_PROPERTY}: ${INTERNAL_PREFIX}host.${STATES_PROPERTY}${
          moduleUsesFormInternals(state)
            ? `, ${FORM_INTERNALS_PROPERTY}: ${INTERNAL_PREFIX}host.${FORM_INTERNALS_PROPERTY}`
            : ''
        }`
      : '';
  // The change channel rides the same literal for the depth-1 child setup host.
  const forwardedPropertyChange = moduleUsesPropertyChange(state)
    ? `, ${PROPERTY_CHANGE_PROPERTY}: ${INTERNAL_PREFIX}host.${PROPERTY_CHANGE_PROPERTY}`
    : '';
  // `16b-EB`: the registration channel AND the update-phase sink ride the same
  // literal, so the root setup can register its handler and the body's refresh
  // subscriptions can be guarded. Guests: modules without the intrinsic keep
  // today's bytes, including every two-argument `guardUpdate(fn)` call, which
  // then keeps the pre-`16b-EB` propagating form.
  const forwardedErrorBoundary = moduleUsesErrorBoundary(state)
    ? `, ${ERROR_HANDLER_PROPERTY}: ${INTERNAL_PREFIX}host.${ERROR_HANDLER_PROPERTY}, ${ERROR_REPORT_PROPERTY}: ${INTERNAL_PREFIX}host.${ERROR_REPORT_PROPERTY}`
    : '';
  // `16b-CTX`: the channel rides the same literal, so the mount/claim body's
  // consumer alias and the setup factory's provider registration resolve the one
  // element scope. Guests: modules without the intrinsic keep today's bytes.
  const forwardedContext = moduleUsesContext(state)
    ? `, ${CONTEXT_SCOPE_PROPERTY}: ${INTERNAL_PREFIX}host.${CONTEXT_SCOPE_PROPERTY}`
    : '';
  const claim =
    state.diagnostics.length === 0
      ? emitClaimFunction(
          file,
          component,
          records,
          componentByName,
          state.emission,
          sharedClaimCursor,
          rootSetup,
          aliasesSetupRecord,
          rootInstance === component.name,
          connectHooks.some((hook) => !hook.receivesEnv)
            ? rootSetup
              ? 'bindings'
              : 'setup'
            : null,
          connectHooks.some((hook) => hook.receivesEnv) ? (rootSetup ? 'bindings' : 'setup') : null,
          retention,
          claimStyleLinkPrefix,
          crossModuleChildren,
          state.helpers,
          projectionOwnState,
        )
      : null;
  if (claim !== null && claim.diagnostics.length > 0) {
    return refusedComponent([...state.diagnostics, ...claim.diagnostics], state);
  }
  const retained = claim?.usesRetainedNodes ? `, retained: ${INTERNAL_PREFIX}host.retained` : '';
  if (state.requiresPropsChanged || sharedPlan?.requiresPropsChanged === true) {
    // The root instance's defining scope is the host props channel: the
    // original OEIR_LEAF_MISSING_VALUE contract stays at factory creation.
    factoryLines.push(
      `  const ${INTERNAL_PREFIX}propsChanged = ${INTERNAL_PREFIX}host.propsChanged; if (${INTERNAL_PREFIX}propsChanged === undefined) throw new Error("OEIR_LEAF_MISSING_VALUE: propsChanged");`,
    );
    factoryLines.push(
      `  const ${mountHostVar} = { bindings: ${INTERNAL_PREFIX}host.bindings, propDeps: [${INTERNAL_PREFIX}propsChanged], propDepsFor: ${INTERNAL_PREFIX}host.propDepsFor${retained}${forwardedInstance}${registry}${forwardedHostElement}${forwardedPropertyChange}${forwardedErrorBoundary}${forwardedContext} };`,
    );
  } else {
    const forwardedPropSelector =
      state.usesPropSelector ||
      claim?.usesPropSelector === true ||
      sharedPlan?.usesPropSelector === true
        ? `, propDepsFor: ${INTERNAL_PREFIX}host.propDepsFor`
        : '';
    factoryLines.push(
      `  const ${mountHostVar} = { bindings: ${INTERNAL_PREFIX}host.bindings, propDeps: []${forwardedPropSelector}${retained}${forwardedInstance}${registry}${forwardedHostElement}${forwardedPropertyChange}${forwardedErrorBoundary}${forwardedContext} };`,
    );
  }
  const recipeFields = [
    '  return createRecipe({',
    `    definitionOwner: ${INTERNAL_PREFIX}owner,`,
    `    source: ${JSON.stringify(`${file}#${component.name}`)},`,
    '    mount(__oe_scope) {',
    `      return ${component.name}${MOUNT_SUFFIX}(${MOUNT_SCOPE}, ${INTERNAL_PREFIX}host.props, ${mountHostVar});`,
    '    },',
  ];
  if (claim !== null) {
    recipeFields.push(
      '    claim(__oe_scope, __oe_props, __oe_parent) {',
      `      return ${component.name}${CLAIM_SUFFIX}(${MOUNT_SCOPE}, ${INTERNAL_PREFIX}host.props, ${mountHostVar}, __oe_parent);`,
      '    },',
    );
  }
  recipeFields.push('  });', '}', '');
  factoryLines.push(...recipeFields);
  const mountLines = [...mountPrologue, ...state.lines, '}', ''];
  const claimLines = claim?.lines ?? [];
  // M08-1a/M08-1b: a component that can claim existing DOM also emits the HTML
  // it would have produced, so the same proof surface exists on both sides. It
  // is appended after the claim chunk, which keeps every already-recorded
  // segment/placement line offset untouched.
  const ssr =
    claim === null || omitSsr === true
      ? null
      : emitSsrFunction(
          file,
          component,
          rootDirectory,
          records,
          componentByName,
          state.emission,
          lightRoot,
          rootInstance ?? null,
          crossModuleChildren,
          state.helpers,
          projectionOwnState,
          ssrPropsSource,
        );
  if (ssr !== null && ssr.diagnostics.length > 0) {
    return refusedComponent([...state.diagnostics, ...ssr.diagnostics], state);
  }
  const ssrLines = ssr?.lines ?? [];
  // Chunk offsets are physical lines: a multi-line lowered expression inside an
  // earlier chunk occupies more generated lines than one array element. The
  // root setup factory (when emitted) is the component chunk's first fragment,
  // so every later chunk shifts by its ACTUAL line count — never a constant.
  const setupShift = fragmentLineCount(setupLines);
  const claimShift = setupShift + fragmentLineCount(mountLines) + fragmentLineCount(factoryLines);
  const ssrShift = claimShift + fragmentLineCount(claimLines) + fragmentLineCount(binderLines);
  const shift = setupShift + fragmentLineCount(mountPrologue);
  return {
    lines: [
      ...setupLines,
      ...mountLines,
      ...factoryLines,
      ...claimLines,
      ...binderLines,
      ...ssrLines,
    ],
    diagnostics: state.diagnostics,
    requiredBindings: [
      ...new Set([
        ...state.requiredBindings,
        ...state.moduleRequiredBindings,
        ...(sharedPlan?.requiredBindings ?? []),
      ]),
    ].sort(),
    requiredProps: [
      ...new Set([
        ...state.requiredProps,
        ...state.moduleRequiredProps,
        ...(sharedPlan?.requiredProps ?? []),
      ]),
    ].sort(),
    requiresPropsChanged: state.requiresPropsChanged || sharedPlan?.requiresPropsChanged === true,
    rootInstanceFactory: rootSetup ? GENERATED_ROOT_INSTANCE_NAME : null,
    hasClaim: claim !== null,
    hasSsr: ssr !== null,
    segments: [
      ...setupSegments,
      ...shiftGeneratedLines(state.segments, shift),
      ...shiftGeneratedLines(claim?.segments ?? [], claimShift),
      ...shiftGeneratedLines(ssr?.segments ?? [], ssrShift),
    ],
    placements: [
      ...setupPlacements,
      ...shiftGeneratedLines(state.placements, shift),
      ...shiftGeneratedLines(claim?.placements ?? [], claimShift),
      ...shiftGeneratedLines(ssr?.placements ?? [], ssrShift),
    ],
  };
}
