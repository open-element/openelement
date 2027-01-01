/**
 * The function-component frontend's compiler-private model vocabulary: the
 * lowered expression reference, the JSX value/tree node union, recipes,
 * resources (declarations), lifecycle hooks, context providers, the component
 * and module records, the lifecycle-admission mode and the frontend options and
 * result types.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every declaration
 * below is the original file's text, moved verbatim. Nothing here is
 * serialized, package-exported or written to disk: the model is consumed by
 * the M05/M06 generators through the frontend entry.
 */
import { classifyIntrinsicAttribute } from './attribute-classification.ts';
import type { ModuleAsyncEvent } from './async-event-handlers.ts';
import type { PropsTypeModuleResolver } from './props-type.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { ExprId, ExpressionRegistry } from './expression-registry.ts';
import type {
  BindingId,
  EvaluationMode,
  ImportClassifier,
  ResolvedModule,
  SourceSpan,
} from './scope-resolution.ts';

// ─── Component model (compiler-private; M05/M06 consumers) ─────────────────

/** One lowered expression reference: registry id + evaluation mode. */
export interface FunctionExpressionRef {
  readonly id: ExprId;
  readonly mode: EvaluationMode;
  readonly span: SourceSpan;
}

export interface FunctionModelStaticAttribute {
  readonly kind: 'static';
  readonly name: string;
  readonly value: string;
  /** A bare attribute on a spread-bearing component passes a boolean value. */
  readonly bare?: true;
  readonly span: SourceSpan;
}

export interface FunctionModelDynamicAttribute {
  readonly kind: 'dynamic';
  readonly name: string;
  readonly channel: ReturnType<typeof classifyIntrinsicAttribute>;
  readonly expression: FunctionExpressionRef;
  /**
   * Non-empty for a SPREAD-sourced write only: the static member access the
   * phase emitters append to the lowered spread source (`name` reads
   * `.name`; a non-identifier attribute key reads `["aria-label"]`). The
   * source record is the authored `{...props}` / `{...attrs}` argument, so the
   * write reads the live member exactly where the spread sits.
   */
  readonly accessor?: string;
  readonly span: SourceSpan;
}

export type FunctionModelAttribute = FunctionModelStaticAttribute | FunctionModelDynamicAttribute;

export interface FunctionModelElement {
  readonly kind: 'element';
  readonly tag: string;
  readonly attributes: readonly FunctionModelAttribute[];
  readonly children: readonly FunctionModelNode[];
  readonly span: SourceSpan;
}

export interface FunctionModelFragment {
  readonly kind: 'fragment';
  readonly children: readonly FunctionModelNode[];
  readonly span: SourceSpan;
}

export interface FunctionModelText {
  readonly kind: 'text';
  readonly value: string;
  readonly span: SourceSpan;
}

export interface FunctionModelDynamicText {
  readonly kind: 'dynamic-text';
  readonly expression: FunctionExpressionRef;
  readonly span: SourceSpan;
}

export interface FunctionModelComponentSpread {
  readonly kind: 'spread';
  readonly expression: FunctionExpressionRef;
  readonly span: SourceSpan;
}

export interface FunctionModelComponentRef {
  readonly kind: 'component-ref';
  readonly name: string;
  readonly props: readonly FunctionModelAttribute[];
  /** Source-ordered JSX operands when this reference contains a spread. */
  readonly spreadProps?: readonly (FunctionModelAttribute | FunctionModelComponentSpread)[];
  /** Pass the incoming caller-owned children recipe to this reference. */
  readonly forwardsChildren?: true | 'copy';
  /**
   * The children recipe this reference passes as `props.children` (M06b2a,
   * JSX value model §4.4): non-null only for `<Frame>…</Frame>`, where the
   * children node list is the fragment recipe with this id. A recipe id, never
   * a data prop: `props.children` is a recipe channel the child projects, not a
   * value the authored expression may read.
   */
  readonly childrenRecipeId: string | null;
  readonly span: SourceSpan;
}

/** An ordinary snapshot evaluated when its guarded branch is entered. */
export interface FunctionModelBranchLocal {
  readonly binding: BindingId;
  readonly initializer: FunctionExpressionRef;
  /** Consecutive lexical assignments run once before this arm renders. */
  readonly assignments?: readonly FunctionExpressionRef[];
  readonly span: SourceSpan;
  /** A local evaluated by the enclosing guard selector and captured on return. */
  readonly guardCapture?: { readonly selector: number; readonly index: number };
}

/** Reuse the existing alternate-arm key; real guard returns use higher keys. */
export const GUARD_FALLTHROUGH = 2;

/** A lexical guard selector chooses a return without projecting any DOM. */
export type FunctionModelGuardStep =
  | { readonly kind: 'locals'; readonly locals: readonly FunctionModelBranchLocal[] }
  | {
      readonly kind: 'test';
      readonly test: FunctionExpressionRef;
      readonly then: readonly FunctionModelGuardStep[];
      readonly otherwise: readonly FunctionModelGuardStep[];
    }
  | {
      readonly kind: 'switch';
      readonly test: FunctionExpressionRef;
      readonly clauses: readonly {
        readonly test: FunctionExpressionRef | null;
        readonly steps: readonly FunctionModelGuardStep[];
      }[];
    }
  | { readonly kind: 'block'; readonly steps: readonly FunctionModelGuardStep[] }
  | { readonly kind: 'break' }
  | { readonly kind: 'select'; readonly arm: number; readonly captures: readonly BindingId[] };

export interface FunctionModelCondition {
  readonly kind: 'condition';
  readonly test: FunctionExpressionRef;
  /** A finite registry case compares the captured lookup result to this arm. */
  readonly componentCase?: number;
  /** Ordered short-circuit tests with the same fallthrough arm. */
  readonly andTests?: readonly FunctionExpressionRef[];
  /** Shared fallback selection for a statement with returning and falling-through paths. */
  readonly guardSelection?: {
    readonly selector: number;
    readonly steps: readonly FunctionModelGuardStep[];
    /** The guard reads its arm directly from one tracked registry lookup. */
    readonly registryLookup?: true;
  };
  /** A nested choice among actual returns selected by the enclosing guard. */
  readonly guardMatch?: { readonly selector: number; readonly arm: number };
  readonly consequent: readonly FunctionModelNode[];
  readonly alternate: readonly FunctionModelNode[] | null;
  readonly consequentLocals?: readonly FunctionModelBranchLocal[];
  readonly alternateLocals?: readonly FunctionModelBranchLocal[];
  readonly span: SourceSpan;
}

export interface FunctionModelList {
  readonly kind: 'list';
  /** Authored mapper parameter name (`items.map((item) => …)`). */
  readonly parameter: string;
  /**
   * A19-01: authored mapper INDEX parameter name (`items.map((item, i) => …)`).
   * Entry-local exactly like the item; absent for the one-parameter spelling.
   */
  readonly indexParameter?: string;
  readonly items: FunctionExpressionRef;
  readonly optionalReceiver?: true;
  readonly key: FunctionExpressionRef | null;
  /** A19-01: entry-local const declarations of a block-bodied mapper. */
  readonly locals?: readonly FunctionModelBranchLocal[];
  readonly template: readonly FunctionModelNode[];
  readonly span: SourceSpan;
}

export interface FunctionModelInsertionSite {
  readonly kind: 'insertion-site';
  readonly recipeId: string;
  readonly span: SourceSpan;
}

export interface FunctionModelChildrenProjection {
  readonly kind: 'children-projection';
  readonly span: SourceSpan;
}

export type FunctionModelNode =
  | FunctionModelElement
  | FunctionModelFragment
  | FunctionModelText
  | FunctionModelDynamicText
  | FunctionModelComponentRef
  | FunctionModelCondition
  | FunctionModelList
  | FunctionModelInsertionSite
  | FunctionModelChildrenProjection;

/** A value-position JSX node lowered to a reusable recipe (M02 §recipe). */
export interface FunctionModelRecipe {
  readonly id: string;
  /**
   * What one insertion mounts: a JSX value (element or component reference) or,
   * for a children recipe (M06b2a), the fragment wrapping a component
   * reference's JSX children (`<Frame>…</Frame>` passes this as
   * `props.children`).
   */
  readonly target: FunctionModelElement | FunctionModelComponentRef | FunctionModelFragment;
  readonly span: SourceSpan;
}

/** One component-scope value declaration. */
export interface FunctionModelResource {
  readonly name: string;
  readonly mutable?: true;
  readonly componentChoice?: true;
  /**
   * `ref` is a `16b-REF` NODE HANDLE, not a readable value: it is a
   * compiler-owned object whose `current` field the emitted `ref` channel
   * writes on attach and clears on detach. Its `expression` carries the
   * OPTIONAL authored notification callback (the same
   * `(element | null) => void | cleanup` contract the plain `ref` channel
   * already has), lowered in `handler` mode; `null` means "handle only, no
   * notification". A `ref` handle differs from `local` in that its initializer
   * is not evaluated once as a snapshot — the compiler emits the handle itself.
   *
   * `context` is a `16b-CTX` CONSUMER (`const value = useContext(token)`): the
   * name is bound to ONE persistent consumer-local Signal the compiler builds in
   * the retained setup factory, so a tracked slot reading `.value` is a real
   * reactive dependency (unlike `ref`) and a reconnect re-reads the nearest
   * provider into the same object. `expression` carries the lowered TOKEN.
   */
  readonly kind: 'signal' | 'computed' | 'local' | 'ref' | 'context' | 'host' | 'internals';
  /** Lowered initializer/derivation; absent when the declared form has none. */
  readonly expression: FunctionExpressionRef | null;
  /**
   * The reusable JSX value this declaration created (M06b1a-2): non-null only
   * for an identifier bound to a direct JSX initializer, where `expression` is
   * null. The generator emits one recipe per declaration and every `{name}`
   * slot refers to it by this id; it never re-derives the link from spans.
   */
  readonly recipeId: string | null;
  readonly span: SourceSpan;
}

/**
 * One admitted lifecycle intrinsic statement of the generated element ROOT
 * setup (`16b-LC`, option 1a): a direct top-level `onConnect(cb)` or
 * `onDispose(cb)` call whose callee is a canonical named import of
 * '@openelement/element' (aliases followed). The callback is lowered exactly
 * like any other authored expression (type-erased, JSX-free), so the generator
 * emits it as an ordinary closure inside the compiler-owned
 * `__oe_rootInstance` factory; the intrinsic call itself is erased.
 *
 * The model carries no runtime hook identity: there is no dispatcher, no
 * hook-order slot and no callback-context record. `receivesEnv` is a plain
 * static fact about the authored callback: `true` when it declares the one
 * admitted `env` parameter, `false` when it keeps the zero-argument form. The
 * generator uses it only to decide whether the replay passes the env argument
 * (zero-argument callbacks and their emitted bytes stay exactly as they were).
 * Nested/hostless component hooks are admitted module-wide; their placement
 * verdict stays with the generator (authored-span refusal).
 */
export interface FunctionModelLifecycleHook {
  readonly kind: 'connect' | 'dispose' | 'property-change' | 'error';
  readonly callback: FunctionExpressionRef;
  /** `true` when the authored callback declares the one admitted env parameter. */
  readonly receivesEnv: boolean;
  /**
   * `true` when the callback reads the env/event `states` property (directly,
   * via an element access, destructured, or by passing the env object along).
   * The generated-element emitter forwards this fact so the shell injects the
   * ElementInternals capability only for modules that actually read states.
   */
  readonly usesStates: boolean;
  /**
   * True for a top-level `effect(fn)` statement lowered to a connection-scoped
   * registration: the emitted connect record wraps the lowered call in
   * `() => (effect(fn))` so its returned unsubscribe becomes the connection
   * cleanup (run at disconnect, restarted on reconnect, never during SSR).
   */
  readonly wrapsEffect?: true;
  readonly span: SourceSpan;
}

/**
 * One admitted `16b-CTX` PROVIDER statement of a generated component setup.
 *
 * `provideContext(token, () => value)` is erased into the retained setup
 * factory, which registers it on the component's owner scope. The value is a
 * THUNK by contract: the emitted closure is re-read on connect and after every
 * declared-property commit, so "provider changed" is this lane's existing change
 * channel and no second reactivity model is introduced (the lane deliberately
 * has no author `computed`).
 */
export interface FunctionModelContextProvider {
  /** The lowered context token expression (usually a static module import). */
  readonly token: FunctionExpressionRef;
  /** The lowered value thunk — an inline arrow/function expression. */
  readonly value: FunctionExpressionRef;
  readonly span: SourceSpan;
}

/** One function component of the module. */
export interface FunctionModelComponent {
  readonly name: string;
  /** Authored props parameter name; `null` for a destructured props parameter. */
  readonly propsParam: string | null;
  /** An ordinary parameter snapshot, evaluated once before the component body. */
  readonly propsPattern?: {
    readonly expression?: FunctionExpressionRef;
    readonly source: string;
    readonly bindings: readonly { readonly name: string; readonly span: SourceSpan }[];
    readonly span: SourceSpan;
  };
  readonly resources: readonly FunctionModelResource[];
  /** Non-returning setup conditions in their authored positions. */
  readonly setupConditions?: readonly FunctionExpressionRef[];
  readonly recipes: readonly FunctionModelRecipe[];
  readonly roots: readonly FunctionModelNode[];
  /**
   * The admitted root lifecycle intrinsic statements, in authored order
   * (`16b-LC`). Empty for every other component and for a hook-free root; the
   * generator is the only consumer.
   */
  readonly lifecycle: readonly FunctionModelLifecycleHook[];
  /**
   * The admitted `16b-CTX` provider statements, in authored order. Empty for a
   * component that provides nothing; the generator is the only consumer.
   */
  readonly contextProviders: readonly FunctionModelContextProvider[];
  /**
   * True when an expression in this component calls the compiler-lowered
   * `emit(...)` intrinsic, so the component needs the host-element record
   * channel in every phase that can evaluate that expression.
   */
  readonly usesHostElement?: true;
  readonly span: SourceSpan;
}

/** The lowered module: components plus the per-compilation expression sidecar. */
/**
 * One static import of the authored module, as the generated lane may keep it.
 *
 * The generated module replaces the authored one at the same graph position, so
 * a used import is re-emitted verbatim (`specifier` + the local spelling) and a
 * read of it stays a direct module reference instead of becoming a host
 * binding. The sidecar helper and the erased intrinsics are never READ in a
 * component body, so they are never re-emitted.
 */
export interface FunctionModelImport {
  readonly specifier: string;
  readonly imported: string;
  readonly local: string;
  readonly form: 'named' | 'default' | 'namespace';
}

export interface FunctionModelModule {
  /** Native module declarations considered by the Vite event preamble. */
  readonly moduleAsyncEvents?: readonly ModuleAsyncEvent[];
  /** Authored binding-name offsets proven erasable by registry selection. */
  readonly erasedRegistryDeclarations?: ReadonlySet<number>;
  readonly file: string;
  readonly components: readonly FunctionModelComponent[];
  /** A2 sidecar: lowered text, captures/dependencies, anchors, segments. */
  readonly expressions: ExpressionRegistry;
  /**
   * The module's static (non-type-only) imports. Optional so a hand-built model
   * in a fixture keeps its exact meaning; the generated lane treats an absent
   * list as "no import channel".
   */
  readonly imports?: readonly FunctionModelImport[];
}

/**
 * `16b-LC` compiler-private lifecycle admission (never author syntax).
 *
 * - `root`: only the named component's direct top-level intrinsics are admitted
 *   (the pre-nested slice behavior);
 * - `module`: every component's direct top-level intrinsics are admitted. ONLY
 *   the generated-element lane selects this mode, and the GENERATOR owns
 *   placement: a hook is carried only by the generated element root setup or a
 *   depth-1 retained hostless child setup; every other placement fails closed
 *   with the authored span. No dispatcher, hook slot or lifecycle context is
 *   introduced.
 *
 * Omitted (function pages, leaf tests, the facts projection) keeps the existing
 * statement grammar exactly: a hook call stays the "statement outside the
 * admitted component grammar" refusal (`OEC9041`).
 */
export type FunctionLifecycleAdmission =
  | { readonly admission: 'root'; readonly root: string }
  | { readonly admission: 'module' };

export interface FunctionFrontendOptions {
  readonly resolveTypeModule?: PropsTypeModuleResolver | undefined;
  /** Host classifier for imported symbols (A1 §6); omitted = nothing known. */
  readonly importClassifier?: ImportClassifier;
  /** Compiler-private lifecycle admission; see {@linkcode FunctionLifecycleAdmission}. */
  readonly lifecycleAdmission?: FunctionLifecycleAdmission;
}

export interface FunctionFrontendResult {
  /** Non-null only when `diagnostics` is empty (fail closed). */
  readonly module: FunctionModelModule | null;
  /** Existing lexical resolution for compiler-private consumers of a successful model. */
  readonly resolved?: ResolvedModule;
  readonly diagnostics: readonly CompilerDiagnostic[];
  /** Non-fatal compile-time advisories (such as setup-time reactive snapshots). */
  readonly warnings?: readonly CompilerDiagnostic[];
}
