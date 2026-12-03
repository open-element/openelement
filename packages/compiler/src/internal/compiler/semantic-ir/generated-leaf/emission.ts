/**
 * Shared emission state and JavaScript text helpers.
 *
 * The emission core is split by the mechanism it provides (Alpha18 wave 5), and
 * this entry re-exports the same surface every emitter has always imported:
 *
 * - `emission-names.ts` — the fixed compiler-owned names, suffixes and patterns;
 * - `emission-state.ts` — the shared `EmitState` record, its placement type and
 *   the retention plan;
 * - `emission-context.ts` — the module import context and the host-resolved
 *   cross-module component target table;
 * - `emission-text.ts` — physical-line accounting, source-map segments, the
 *   push/pushParts writers and the entry-local refresh helpers;
 * - `emission-dependencies.ts` — record resolution, read declaration,
 *   dependency naming and subscription emission;
 * - `emission-features.ts` — the module-wide channel gates.
 *
 * The split is a verbatim move: no emitted text, placement or diagnostic
 * changed, and the byte-identity corpus gate covers every consumer.
 */

export {
  ADMITTED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
  CONSUMED_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
export {
  ATTRIBUTE_PATTERN,
  CLAIM_PARENT,
  CLAIM_SUFFIX,
  ERROR_REPORT_PROPERTY,
  HTML_NAMESPACE,
  IDENTIFIER_PATTERN,
  INTERNAL_PREFIX,
  LIST_ENTRY_INDEX,
  LIST_ENTRY_MATCHER,
  MOUNT_HOST,
  MOUNT_PROPS,
  MOUNT_SCOPE,
  MOUNT_SUFFIX,
  RECIPE_REFERENCE_CALLEE,
  SSR_CHILDREN_RENDER,
  SSR_HELPER_PREFIX,
  SSR_SUFFIX,
  SVG_NAMESPACE,
  TAG_PATTERN,
  TRANSACTION_VAR,
} from './emission-names.ts';
export { type EmitState, type ExpressionPlacement, type RetentionPlan } from './emission-state.ts';
export {
  type ExternalComponentContext,
  type ExternalComponentTarget,
  type ModuleImportContext,
  externalComponentContextOf,
  externalComponentContexts,
  externalComponentOf,
  importContextOf,
  importContexts,
  registerExternalComponentUse,
} from './emission-context.ts';
export {
  type SpanLike,
  diag,
  emitLocalRefresh,
  fragmentLineCount,
  nextName,
  originArgs,
  push,
  pushParts,
  readsEntryLocal,
  registerRefresh,
  toIrSpan,
} from './emission-text.ts';
export {
  type Dependency,
  componentPropAdmitted,
  declareReads,
  dependencyNames,
  emitDependencySubscriptions,
  isPropsRead,
  recordFor,
} from './emission-dependencies.ts';
export { moduleUsesErrorBoundary } from './emission-features.ts';
