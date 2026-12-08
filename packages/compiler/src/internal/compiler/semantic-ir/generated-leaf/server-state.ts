/**
 * The SSR emission record and the `EmitState` it is built from.
 *
 * Split from `server-emission.ts` (Alpha18 L1): every SSR producer returns the
 * same four-field record (`lines`/`diagnostics`/`segments`/`placements`), and
 * `ssrEmitState` is the one constructor of the state the producers write into.
 * The mount-only fields stay inert here; keeping the constructor beside the
 * record makes that contract explicit in one place.
 */

import type { EmissionHelpers } from './runtime-imports.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import { type IrDiagnostic } from '../types.ts';
import { type EmissionSegment } from '../../semantic-core/source-map.ts';
import { declaredRecipeIdSet, textSlotOrdinals } from './structure.ts';
import {
  type LeafEmissionContext,
  type ExpressionPlacement,
  type EmitState,
  MOUNT_SCOPE,
  MOUNT_HOST,
  SSR_CHILDREN_RENDER,
} from './emission.ts';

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

/**
 * A fresh `EmitState` for SSR. SSR uses only the expression placement/segment
 * machinery and the binding declaration; the mount-only fields stay inert.
 */
export function ssrEmitState(
  component: FunctionModelComponent,
  file: string,
  propsName: string | null,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  emission: LeafEmissionContext,
  projectsChildren: boolean,
  helpers: EmissionHelpers,
): EmitState {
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
    propsName,
    requiresPropsChanged: false,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
    scopeVar: MOUNT_SCOPE,
    hostVar: MOUNT_HOST,
    // Composition SSR consumes the SAME model links the mount/claim use: the
    // component map for a component reference and the declared recipe ids for
    // an insertion site. It never re-derives them.
    componentByName,
    declaredRecipeIds: declaredRecipeIdSet(component),
    recipeNames: new Set(),
    recipeVars: new Map(),
    entryNames: new Set(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: projectsChildren ? SSR_CHILDREN_RENDER : null,
    directorySource: `${file}#${component.name}`,
    claimCursorShared: false,
    claimStyleLinkPrefix: false,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: false,
    emitTextBoundaries: true,
    textOrdinals: textSlotOrdinals(component.roots),
    claimEntry: null,
    // SSR producers never mount a logical instance: no ledger text.
    retention: null,
    retainBody: false,
    leafBody: false,
    retainsChildren: false,
    claimTimeRecipeDepth: 0,
    crossModuleChildren: false,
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
