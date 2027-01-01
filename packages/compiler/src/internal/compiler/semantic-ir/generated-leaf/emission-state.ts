/**
 * The shared emission state record, its placement type and the retention plan
 * the component/claim/mount emitters read.
 */

import type {
  FunctionModelComponent,
  FunctionModelComponentRef,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { IrDiagnostic } from '../types.ts';
import type { EmissionHelpers } from './runtime-imports.ts';
import type { EmissionSegment } from '../../semantic-core/source-map.ts';
import type { LeafEmissionContext } from './emission-context.ts';
import type { SharedBindingPlan } from './shared-bindings.ts';
import type { SetupLocal } from './instance-retention.ts';
import { MOUNT_HOST, MOUNT_SCOPE } from './emission-names.ts';

/** One lowered-expression placement in the emitted module (compiler-private). */
export interface ExpressionPlacement {
  readonly exprId: string;
  /** 1-based generated line where the lowered text starts. */
  readonly generatedLine: number;
  /** 0-based generated column where the lowered text starts. */
  readonly generatedColumn: number;
  /** 1-based authored line of the expression. */
  readonly authoredLine: number;
  /** 0-based authored column of the expression start. */
  readonly authoredColumn: number;
}

export type LinePart = string | { readonly record: LoweredExpressionRecord };

export interface EmitState {
  readonly component: FunctionModelComponent;
  /**
   * The ONE per-emission module context this body belongs to: the static
   * import table and the cross-module target table, created by the
   * `generateLeafModule` call that owns this emission. Every state a body
   * derives (setup/mount/claim/SSR) copies this reference, so a generation
   * never consults process-global state for it.
   */
  readonly emission: LeafEmissionContext;
  /**
   * This SSR body belongs to the ELEMENT ROOT, whose host record
   * has no bindings channel — so its `signal`/`computed` resources are created
   * inline per render instead of being read from `host.bindings`.
   */
  elementRootBinding?: boolean;
  /**
   * A18-06 / #1818 increment B: this body belongs to a CROSS-MODULE recipe
   * child (a frozen-entry mount/claim/SSR phase), so its own
   * `signal`/`computed`/`local`/`ref` resources are created ONCE PER
   * PROJECTION inside this body instead of being demanded from a retained
   * `createInstance`/`bindings` record (the child has no shell instance and its
   * recipe entry has no setup member — the frozen four-member ABI is unchanged).
   * Reads of one are closure captures over the emitted local, never host-binding
   * demands, which is what lets the child's tracked slots subscribe to its own
   * state on the projection scope the parent handed it.
   */
  projectionOwnState?: boolean;
  readonly helpers: EmissionHelpers;
  /** This mount or claim body uses the field-specific host props channel. */
  usesRetainedNodes?: boolean;
  usesPropSelector: boolean;
  readonly lines: string[];
  /**
   * Physical generated lines emitted so far in this chunk. `lines` holds one
   * array element per statement, but a multi-line lowered expression is ONE
   * element containing real newlines; line numbers must count those, or every
   * placement after it drifts by the embedded-newline count.
   */
  physicalLine: number;
  indent: number;
  readonly diagnostics: IrDiagnostic[];
  readonly requiredBindings: Set<string>;
  readonly requiredProps: Set<string>;
  readonly hostBindings: Set<string>;
  readonly localResources: Set<string>;
  /** Lexical binding identities in enclosing early-return arms. */
  guardLocals?: ReadonlySet<string>;
  counter: { value: number };
  readonly propsName: string | null;
  requiresPropsChanged: boolean;
  /** Source Map v3 segments for this component, in module-local line numbers. */
  readonly segments: EmissionSegment[];
  readonly placements: ExpressionPlacement[];
  /** Dedupe generated positions (a consumer must not see ambiguous duplicates). */
  readonly segmentKeys: Set<string>;
  /** The scope variable in the current generated closure (`__oe_scope` by default). */
  scopeVar: string;
  /** The host-record parameter of the module-level mount (`__oe_host`). */
  readonly hostVar: string;
  /** Module component table: component references resolve against it. */
  readonly componentByName: ReadonlyMap<string, FunctionModelComponent>;
  /**
   * Recipe ids declared by a direct component-local JSX initializer (the model
   * `resource.recipeId` link). An insertion site may only target one of these;
   * a recipe created inside an arbitrary expression is never an insertion site.
   */
  readonly declaredRecipeIds: ReadonlySet<string>;
  /**
   * Component-local names bound to a reusable JSX value. Such a name is not a
   * readable value: it may only appear as a `{name}` JSX child (insertion
   * site), never inside an expression.
   */
  readonly recipeNames: ReadonlySet<string>;
  /** Recipe id → generated recipe variable for the component being emitted. */
  readonly recipeVars: Map<string, string>;
  /** Entry-mapper names bound in the current generated builder (not host bindings). */
  readonly entryNames: Set<string>;
  /** Refresh statements for each enclosing entry or retained branch, in DOM order. */
  readonly refreshStack: LinePart[][];
  /** Number of enclosing list-entry templates, which own child prop refreshes on reuse. */
  listDepth: number;
  /** Whether the current mounted entry has an authored key. */
  keyedEntry?: boolean;
  /**
   * Number of enclosing reusable-recipe mount bodies being emitted (M06b2a). A
   * children recipe or a children projection inside one is refused: the recipe
   * instance scope exists per insertion, so the child/children recipe's
   * definition-owner story is not established by this slice.
   */
  recipeDepth: number;
  /**
   * The component mount's one `__oe_props.children` read (M06b2a), or `null` when
   * the component projects no children. Emitted before the roots so the nested
   * branch/entry builders emitted inside the mount close over one value; every
   * projection site inserts through this same recipe.
   */
  childrenRecipeVar: string | null;
  /**
   * M08 composition SSR: recipe id → the module-local render function emitted
   * inside this component's SSR body. One function per referenced recipe, so
   * the same recipe inserted twice calls one function twice. Empty outside
   * composition SSR.
   */
  readonly ssrRecipeVars: Map<string, string>;
  /**
   * M08 composition SSR: the `props.children` renderer parameter of a
   * children-projecting component, or null when this component projects no
   * children. The exported `<Name>__ssr` wrapper supplies null; a component
   * reference supplies the render function of the children recipe it passes.
   */
  ssrChildrenRenderVar: string | null;
  /** `file#Component` label passed to a static sibling directory. */
  directorySource: string;
  /**
   * M07-1: claim walks `__oe_claimCursor` so a nested recipe or component claim
   * continues the parent sibling list instead of restarting at `parent.childNodes`.
   * Static-only claims leave this false and keep the M07a local cursor.
   */
  claimCursorShared: boolean;
  /** M09-2e / #1803: skip the canonical marked stylesheet-link prefix before the root claim walk. */
  claimStyleLinkPrefix: boolean;
  /** Runtime array that collects adopted root nodes, or null for the M07a static return. */
  claimAdoptedVar: string | null;
  /**
   * M08-2 B2: the generated activation-queue variable for the claim being
   * emitted, or null when phase-2 work is emitted inline. Only the shared
   * cursor path queues: its per-element blocks cannot be flushed until the
   * enclosing cursor owner has validated its final structure.
   */
  claimActivationVar: string | null;
  /**
   * Mount emits range markers only when this component emits a
   * claim function. A pure-mount tree leaves the flag false.
   */
  emitDirectoryMarkers: boolean;
  /**
   * M08 text boundary gate. True for a claimable component/chunk: mount emits
   * the same `oe:t` pair the claim consumes, and static adjacent text is
   * normalized to one run. A pure-mount tree leaves the flag false (authored
   * granularity, no inert comments).
   */
  emitTextBoundaries: boolean;
  /**
   * Chunk-local pre-order ordinal for every `dynamic-text` node in the current
   * emitted chunk (component roots or one recipe target). The map is built by
   * the pure `textSlotOrdinals` helper; a missing entry is an internal
   * diagnostic, never a guessed ordinal.
   */
  textOrdinals: ReadonlyMap<FunctionModelNode, number>;
  /**
   * M08 list entry-claim scratch, or null outside an entry claim chunk. The
   * refreshes are function-scoped slot writes the entry's `update(next)` can
   * force; the activate emitters are emitted inside the returned `activate`
   * closure only, so verify performs no write and opens no subscription.
   */
  claimEntry: {
    readonly refreshes: string[];
    readonly activate: Array<() => void>;
  } | null;
  /**
   * Depth-1 nested-retention plan (`16b-LC retained-child`), or null when this module emits
   * today's bytes. Reference sites resolve their retained-vs-legacy emission
   * against `retainedRefs` (reference identity), never a counter or a name.
   */
  readonly retention: RetentionPlan | null;
  /**
   * True while emitting the ROOT retaining body: the only body that brackets an
   * instance pass, retains children and emits the R1–R6 release text. False in
   * every non-root/leaf/recipe body.
   */
  retainBody: boolean;
  /** True while emitting a leaf instance body (aliases the retained record). */
  leafBody: boolean;
  /** This body emits retain calls (root, or a retained body with retained children). */
  retainsChildren: boolean;
  /**
   * Number of enclosing claim-time recipe bodies (M07a). It is separate from
   * `recipeDepth` because claim-time recipe closures are emitted inside the
   * claim chunk without the mount recipe-depth walk; reference sites and
   * release text must treat them as recipe bodies (ineligible, no ledger text).
   */
  claimTimeRecipeDepth: number;
  /**
   * A18-06: this module is the CROSS-MODULE side of the `children` channel
   * (recipe lane). Its claim body hands its live cursor to the caller-owned
   * children recipe, and its SSR entry reads the caller's renderer from
   * `props.children`. Islands (root/nested hosts) set false and keep their
   * pre-existing bytes and fail-closed root guard.
   */
  crossModuleChildren: boolean;
  /**
   * The setup alias a module-level shared binder must reproduce, `false` when
   * this component cannot share bindings, or undefined before the mount setup
   * decision is recorded.
   */
  sharedBindSetup?:
    | false
    | { readonly locals: readonly SetupLocal[]; readonly hostProperty: string };
  /** The shared binding plan active for this mount/claim body, if any. */
  sharedBindPlan?: SharedBindingPlan | null;
  /** Module-level helper declarations emitted after the component bodies. */
  readonly moduleLines: string[];
  /** Binding/prop demands contributed by module-level helper bodies. */
  readonly moduleRequiredBindings: Set<string>;
  readonly moduleRequiredProps: Set<string>;
  /** Compact claim helper tracking for multi-element `<Name>__claim` bodies. */
  claimCompact?: {
    readonly file: string;
    usedSvg: boolean;
    usedHtmlInSvg: boolean;
    usedFile: boolean;
    usedLoc: boolean;
    usedEmpty: boolean;
    usedClaimEl: boolean;
  };
}

/**
 * DEPTH-1 nested-retention plan (`16b-LC retained-child`, plan v3 §4.1).
 *
 * The generated ROOT mount/claim body is the ONE "root retaining body": it
 * brackets an instance pass and retains its DIRECT hostless child instances.
 * A non-root component becomes a "leaf instance body" when every reference to
 * it is a retention-eligible root-body site and its setup locals pass the
 * root-style gateway (no setup local reads a host `bindings` name or
 * `propsChanged`). Its body aliases the retained record and emits NO ledger
 * text; references inside it stay today's legacy text.
 *
 * Eligibility is a monotone fixpoint over every emitted reference:
 *
 * - a reference is retention-eligible only when it is emitted in the root
 *   body, outside a recipe/claim-time recipe body and outside a list entry;
 * - a target is demoted as soon as ANY reference to it is ineligible, and a
 *   demoted target's root-body sites then emit today's legacy text (no
 *   cascade to other targets: every non-root owner is ineligible by rule);
 * - a component with no emitted reference is never a leaf body, so a module
 *   that retains nothing keeps today's bytes.
 *
 * The plan is a pure analysis over the function model + expression registry;
 * it emits nothing and fails closed to `null` (today's bytes) on the two
 * whole-module guards: no root marker, or any reference targeting the module
 * root (B3b — conservative superset over every component/recipe path, no new
 * diagnostic).
 */
export interface RetentionPlan {
  /** The module-root component whose bodies are the root retaining body. */
  readonly rootName: string;
  /** Reference sites that emit `retainChildInstance` (mount == claim identity). */
  readonly retainedRefs: ReadonlySet<FunctionModelComponentRef>;
  /** Non-root components emitted as retained (leaf) instance bodies. */
  readonly leafBodies: ReadonlySet<string>;
  /** Leaf targets that also emit their module-scope `<Name>__setup` factory. */
  readonly setupBodies: ReadonlySet<string>;
  /**
   * Bodies that emit retain calls: the root plus every retained component that
   * itself retains children (depth >= 2). A body NOT in this set emits no
   * ledger text; a retained body in this set JOINS the root's transaction.
   */
  readonly retainingBodies: ReadonlySet<string>;
  /**
   * True when at least one retained child is itself a retaining body, so the
   * root body must capture `beginInstancePass`'s token and thread it through
   * the ref-site host literals. False keeps the depth-1 bytes exactly.
   */
  readonly transaction: boolean;
}

/** A fresh nested mount/claim body state derived from its parent state. */
export function createBinderState(state: EmitState): EmitState {
  return {
    ...state,
    usesPropSelector: false,
    lines: [],
    physicalLine: 0,
    indent: 1,
    diagnostics: [],
    requiredBindings: new Set(),
    requiredProps: new Set(),
    hostBindings: new Set(),
    localResources: new Set(state.localResources),
    counter: { value: 0 },
    requiresPropsChanged: false,
    segments: [],
    placements: [],
    segmentKeys: new Set(),
    scopeVar: MOUNT_SCOPE,
    hostVar: MOUNT_HOST,
    recipeVars: new Map(),
    refreshStack: [],
    listDepth: 0,
    recipeDepth: 0,
    childrenRecipeVar: null,
    ssrRecipeVars: new Map(),
    ssrChildrenRenderVar: null,
    claimCursorShared: false,
    claimStyleLinkPrefix: false,
    claimAdoptedVar: null,
    claimActivationVar: null,
    emitDirectoryMarkers: false,
    emitTextBoundaries: state.emitTextBoundaries,
    textOrdinals: new Map(),
    claimEntry: null,
    retention: null,
    retainBody: false,
    leafBody: false,
    retainsChildren: false,
    claimTimeRecipeDepth: 0,
    crossModuleChildren: false,
    projectionOwnState: false,
    sharedBindSetup: false,
    sharedBindPlan: null,
    moduleLines: [],
    moduleRequiredBindings: new Set(),
    moduleRequiredProps: new Set(),
  };
}
