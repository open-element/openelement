/**
 * The per-emission module tables the emitters read: the module import context
 * and the host-resolved cross-module component targets (ADR-0185).
 *
 * Both tables belong to exactly ONE `generateLeafModule` call. The generator
 * creates them before emission and threads them explicitly (`EmitState.emission`
 * and the oracle parameters), so there is NO module-level registry: two
 * generations of the same model — or of two different models in one process —
 * can never observe each other's tables, and a call that omits an option
 * cannot inherit a previous call's state.
 */

import type {
  FunctionModelComponent,
  FunctionModelImport,
} from '../../semantic-core/function-frontend.ts';
import type { SharedBindingPlan } from './shared-bindings.ts';
import type { FunctionModelNode } from '../../semantic-core/function-frontend.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';

/**
 * The module's static import table as the generated lane may keep it.
 *
 * Every `EmitState` construction site reads it from its emission context: a
 * read that resolves to a static import stays a DIRECT module reference (the
 * import is re-emitted verbatim) instead of becoming a host binding the shell
 * would have to supply.
 */
export interface ModuleImportContext {
  readonly byLocal: ReadonlyMap<string, FunctionModelImport>;
  /** First emitted read of a static import, keyed by its unique local name. */
  readonly used: Map<string, SourceSpan>;
  /** Exact lexical identities with a native retained module declaration. */
  readonly retainedFunctions?: ReadonlySet<string>;
}

// ─── Cross-module component targets (B2 / ADR-0185 D-1..D-4) ────────────────

/**
 * One function component resolved across module boundaries.
 *
 * The parent's emitted module imports exactly ONE frozen compiler-private entry
 * per referenced `(stable module id, named export)` identity and calls the SAME
 * phase functions a module-local reference calls:
 *
 *   `Child__mount(scope, props, host)`     — mount, unchanged contract;
 *   `<entry>.claim(scope, props, host, parent, start)` — claim with the
 *       explicit cursor position; returns `[adoptedNodes, continuation]`;
 *   `Child__ssr(props, host)`              — content-only SSR bytes.
 *
 * The identity is the resolved id + export name, never the authored specifier:
 * two spellings that resolve to one module dedupe to one import row, and a
 * module listed twice cannot emit two child module copies.
 */
export interface ExternalComponentTarget {
  /** `<stable module id>#<named export>`; the dedupe key. */
  readonly identity: string;
  /** The frozen entry the child recipe module exports (`__oe_component_<Name>`). */
  readonly entryName: string;
  /** The emitted local import binding the parent call sites use. */
  readonly alias: string;
  /** The authored specifier the one static import is emitted through. */
  readonly specifier: string;
  /** The admitted component's own name (diagnostics and source identity). */
  readonly componentName: string;
  /**
   * True when the target's body projects `props.children` (A18-06). The
   * parent emits the children channel at every reference that authors JSX
   * children; this fact additionally lets a children-less reference fail closed
   * at the authored tag instead of at render time.
   */
  readonly projectsChildren: boolean;
}

/**
 * The module-wide cross-module table, owned by ONE emission context. `byName`
 * is keyed by the authored JSX tag (the import local), `used` collects the
 * entries whose call sites were emitted so the module header emits one static
 * import per referenced identity.
 */
export interface ExternalComponentContext {
  readonly byName: ReadonlyMap<string, ExternalComponentTarget>;
  readonly used: Set<ExternalComponentTarget>;
}

/**
 * The ONE carrier of the module-wide tables a leaf emission reads.
 *
 * `generateLeafModule` creates one context per call (from the model's own
 * imports plus the host-resolved `externalComponents` option) and threads it to
 * every emitter; nothing in this module is module-scoped mutable state.
 */
export interface LeafEmissionContext {
  readonly imports: ModuleImportContext;
  readonly registryField: string;
  readonly inheritedNamespace: ReadonlySet<string>;
  /**
   * Browser production bundles (`clientBundle: true`) omit authored source
   * positions from claim/mount diagnostics: runtime prose is stripped there
   * anyway (`OE_RUNTIME_MESSAGES=false`), and the file/line/column literals
   * only inflate shipped bytes. Dev, SSR and package builds keep them.
   */
  readonly omitClaimOrigins?: boolean;
  /**
   * Production client bundles (`clientBundle: true`) route repeated DOM writes
   * through the shared compact helpers the leaf runtime exports.
   */
  readonly compactDom?: boolean;
  /**
   * The host-resolved cross-module targets, or `undefined` when this module
   * composes no imported component (the emitters then keep their pre-B2 bytes).
   */
  readonly externalComponents: ExternalComponentContext | undefined;
  /**
   * Module-level shared binding plans created by the compact template mount
   * pass and consumed by the corresponding claim walk. One per component; the
   * map belongs to this emission only.
   */
  readonly sharedBindings?: Map<FunctionModelComponent, SharedBindingPlan>;
  /** Module-level condition branch builders keyed by their branch node array. */
  readonly hoistedBuilders?: Map<readonly FunctionModelNode[], string>;
}

/** The cross-module target a JSX tag in this emission names, if any. */
export function externalComponentOf(
  emission: LeafEmissionContext,
  name: string,
): ExternalComponentTarget | undefined {
  return emission.externalComponents?.byName.get(name);
}

/** Record that one emitted call site references the target (header import input). */
export function registerExternalComponentUse(
  emission: LeafEmissionContext,
  target: ExternalComponentTarget,
): void {
  emission.externalComponents?.used.add(target);
}
