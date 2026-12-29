import type { EmissionHelpers } from './runtime-imports.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import { type IrDiagnostic } from '../types.ts';
import { type EmissionSegment } from '../../semantic-core/source-map.ts';
import { componentProjectsChildren, textSlotOrdinals } from './structure-emission-view.ts';
import { declaredRecipeIdSet } from './structure-claimability.ts';
import { type LeafEmissionContext } from './emission-context.ts';
import { type ExpressionPlacement, type EmitState, type RetentionPlan } from './emission-state.ts';
import { INTERNAL_PREFIX, MOUNT_SCOPE, MOUNT_HOST, SSR_CHILDREN_RENDER } from './emission-names.ts';

/**
 * M08-1b dynamic SSR producer. This is the emitted form for a component whose
 * claimable tree contains a dynamic text/attribute/boolean slot. It walks the
 * same `FunctionModelNode` and `LoweredExpressionRecord` inputs as mount and
 * claim; nothing is re-resolved or stored as a program.
 *
 * The emitted body evaluates the lowered text once per call (request-time
 * snapshot), through the runtime's one coercion/escape/security contract. It
 * creates no owner, no DOM, no subscription and no cleanup; a missing host
 * binding keeps the mount's `OEIR_LEAF_MISSING_VALUE: <name>` identity.
 */
export interface SsrEmission {
  readonly lines: readonly string[];
  readonly diagnostics: readonly IrDiagnostic[];
  readonly segments: readonly EmissionSegment[];
  readonly placements: readonly ExpressionPlacement[];
}

type EmitPhase =
  | 'ssr'
  | ({
      retention: RetentionPlan | null;
      crossModuleChildren: boolean;
      projectionOwnState: boolean;
    } & (
      | { kind: 'mount'; claimable: boolean }
      | { kind: 'claim'; sharedCursor: boolean; styleLinkPrefix: boolean }
    ));

/** Each phase owns fresh output buffers, bindings, counters and recipe maps. */
export function createEmitState(
  component: FunctionModelComponent,
  file: string,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  emission: LeafEmissionContext,
  helpers: EmissionHelpers,
  phase: EmitPhase,
): EmitState {
  const client = phase === 'ssr' ? null : phase;
  const retention = client?.retention ?? null;
  const projectsChildren = componentProjectsChildren(component);
  const recipeNames = new Set<string>();
  return {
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
    propsName: component.propsParam,
    requiresPropsChanged: false,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
    scopeVar: MOUNT_SCOPE,
    hostVar: MOUNT_HOST,
    componentByName,
    declaredRecipeIds: declaredRecipeIdSet(
      component,
      client?.kind === 'mount' ? recipeNames : undefined,
    ),
    recipeNames,
    recipeVars: new Map(),
    entryNames: new Set(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: client && projectsChildren ? `${INTERNAL_PREFIX}childrenRecipe` : null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: !client && projectsChildren ? SSR_CHILDREN_RENDER : null,
    directorySource: `${file}#${component.name}`,
    claimCursorShared: client?.kind === 'claim' && client.sharedCursor,
    claimStyleLinkPrefix: client?.kind === 'claim' && client.styleLinkPrefix,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: client?.kind === 'mount' && client.claimable,
    emitTextBoundaries: client?.kind !== 'mount' || client.claimable,
    textOrdinals: textSlotOrdinals(component.roots),
    claimEntry: null,
    retention,
    retainBody: retention?.rootName === component.name,
    leafBody: retention?.leafBodies.has(component.name) === true,
    retainsChildren: retention?.retainingBodies.has(component.name) === true,
    claimTimeRecipeDepth: 0,
    crossModuleChildren: client?.crossModuleChildren ?? false,
    projectionOwnState: client?.projectionOwnState ?? false,
    moduleLines: [],
    moduleRequiredBindings: new Set(),
    moduleRequiredProps: new Set(),
  };
}

export function failedSsr(state: EmitState): SsrEmission {
  return {
    lines: [],
    diagnostics: state.diagnostics,
    segments: [],
    placements: [],
  };
}
