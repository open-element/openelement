/**
 * The module/component resolution tables the emitters read: the module import
 * context and the host-resolved cross-module component targets (ADR-0185).
 *
 * Split out of `emission.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type {
  FunctionModelComponent,
  FunctionModelImport,
} from '../../semantic-core/function-frontend.ts';

/**
 * The module's static import table as the generated lane may keep it.
 *
 * Registered per component in a WeakMap so the many `EmitState` construction
 * sites keep their shape: a read that resolves to a static import stays a
 * DIRECT module reference (the import is re-emitted verbatim) instead of
 * becoming a host binding the shell would have to supply.
 */
export interface ModuleImportContext {
  readonly byLocal: ReadonlyMap<string, FunctionModelImport>;
  readonly used: Map<string, FunctionModelImport>;
  /** Exact lexical identities with a native retained module declaration. */
  readonly retainedFunctions?: ReadonlySet<string>;
  readonly preambleShadowsMath?: boolean;
}

export const importContexts: WeakMap<FunctionModelComponent, ModuleImportContext> = new WeakMap<
  FunctionModelComponent,
  ModuleImportContext
>();

export function importContextOf(
  component: FunctionModelComponent,
): ModuleImportContext | undefined {
  return importContexts.get(component);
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
 * The module-wide cross-module table, registered per component in a WeakMap so
 * every `EmitState` construction site keeps its shape (the same channel the
 * authored import table uses). `byName` is keyed by the authored JSX tag (the
 * import local), `used` collects the entries whose call sites were emitted so
 * the module header emits one static import per referenced identity.
 *
 * The entry is per-EMISSION state: `generateLeafModule` clears it when a call
 * passes no table, so a model generated more than once never leaks a previous
 * call's targets (which would emit a call site without its import row, F2).
 */
export interface ExternalComponentContext {
  readonly byName: ReadonlyMap<string, ExternalComponentTarget>;
  readonly used: Set<ExternalComponentTarget>;
}

export const externalComponentContexts: WeakMap<FunctionModelComponent, ExternalComponentContext> =
  new WeakMap<FunctionModelComponent, ExternalComponentContext>();

export function externalComponentContextOf(
  component: FunctionModelComponent,
): ExternalComponentContext | undefined {
  return externalComponentContexts.get(component);
}

/** The cross-module target a JSX tag in this component names, if any. */
export function externalComponentOf(
  component: FunctionModelComponent,
  name: string,
): ExternalComponentTarget | undefined {
  return externalComponentContextOf(component)?.byName.get(name);
}

/** Record that one emitted call site references the target (header import input). */
export function registerExternalComponentUse(
  component: FunctionModelComponent,
  target: ExternalComponentTarget,
): void {
  externalComponentContextOf(component)?.used.add(target);
}
