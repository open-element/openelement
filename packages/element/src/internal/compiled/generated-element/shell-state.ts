/**
 * The generated-element per-instance state and its accessors.
 *
 * `ElementState` is the ONE record the shell's passes share: the props
 * primitive, the retained instance/connection scopes, the projection and owned
 * region, the form/style/context channels and the per-element feature map.
 * Split out of `shell.ts` (Alpha18 bigpass-l2); every declaration below is the
 * original file's text, moved verbatim (only the export keywords were added so
 * the sibling modules can read the state they share).
 */
import { CompiledStyleScope } from '../../../open-element-styles.ts';
import { abortInstancePass, releaseRetainedChildren } from '../runtime/instance-ledger.ts';
import type { WritableSignal } from '../../signal/types.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { TrackedProps } from '../runtime/props.ts';
import type { Projection } from '../runtime/recipe.ts';
import type { ElementInternalsRecord, GeneratedRootKind } from './root.ts';
import type { GeneratedElementForm } from './form.ts';
import { type createGeneratedElementContext } from './context.ts';
import { descriptorError, isPrimitivePropertyType } from './descriptor.ts';
import type { NormalizedDescriptor, NormalizedProperty } from './descriptor.ts';
import { isJsonPropertySeedRow } from './shell-prop-seed.ts';
import type { RegionState } from './driver-ownership.ts';

/** The element surface the shell adds beyond `HTMLElement`. */
export interface GeneratedElement extends HTMLElement {
  /**
   * Explicit teardown. Detach mode (`true`, the default) removes only the node
   * range this shell mounted or claimed; it never infers ownership from the
   * current children. Plain mode (`false`) releases the projection, the
   * retained instance and the ownership record without detaching the retained
   * DOM, so a later `dispose(true)` cannot upgrade that released handle into a
   * detach. Either mode destroys the retained instance once (its setup cleanups
   * run, first error surfaced after every cleanup was attempted); a later
   * connect therefore creates a NEW instance and re-runs setup (dispose is not
   * disconnect).
   */
  dispose(detachOwnedNodes?: boolean): void;
}

/** Constructor type returned by {@linkcode createGeneratedElementClass}. */
export type GeneratedElementConstructor = new () => GeneratedElement;

export interface ElementState {
  readonly descriptor: NormalizedDescriptor;
  /**
   * The shell writes to a single tracked props record. Its getters read a
   * shared version signal so effects can track property reads.
   */
  readonly tracked: TrackedProps<Record<string, unknown>>;
  readonly props: Readonly<Record<string, unknown>>;
  /**
   * The props primitive's ONE invalidation channel, exposed under the emitted
   * ABI's existing name so generated modules need no byte change. The
   * hand-written counter that used to back this name is deleted (not aliased).
   */
  readonly propsChanged: WritableSignal<number>;
  /**
   * The element/island-lifetime setup scope (LC-0). Created on the first
   * connection and retained across a disconnect; owns setup-owned resources and
   * is disposed exactly once by explicit teardown. Null until the first connect
   * or after teardown/failed first connect.
   */
  instance: LifetimeScope | null;
  /**
   * The per-connection lineage scope: `instance.child()`, created on every
   * successful connect and disposed `dispose(false)` on disconnect. Owns
   * connection-scoped resources; owns no DOM.
   */
  connection: LifetimeScope | null;
  projection: Projection<Record<string, unknown>> | null;
  /**
   * Top-level nodes owned by the last successful mount/claim. Retained across
   * disconnect so a later teardown removes exactly the generated region (never
   * host-appended or borrowed DOM); cleared when ownership is released.
   */
  ownedNodes: readonly Node[] | null;
  /** The declared props most recently delivered to the owned DOM. */
  renderedProps: Record<string, unknown> | null;
  /**
   * The retained setup record: `createInstance`'s return value (or the legacy
   * `createInstance` record). Survives disconnect; nulled by teardown/failed
   * first connect so a later connect re-runs setup on a new instance.
   */
  bindings: Readonly<Record<string, unknown>> | null;
  /**
   * The resolved claim/mount parent and its platform kind. Light holds the
   * host; shadow modes hold the ShadowRoot. The root is retained for the
   * element lifetime (disconnect, reconnect, teardown), never re-discovered.
   */
  root: HTMLElement | ShadowRoot | null;
  rootKind: GeneratedRootKind | null;
  /**
   * True only when `root` was created by this shell's `attachShadow()`.
   * A shell-created root has no pre-existing generated region, so its first
   * connect mounts; an adopted root (DSD or a foreign `attachShadow`) may carry
   * server-rendered content and is claimed on the first connect.
   */
  rootCreatedByShell: boolean;
  /**
   * The ONE element-lifetime style owner for a client-only island's declared
   * sheets (2026-11-20). It is the class lane's `CompiledStyleScope`: adoption,
   * readiness reporting and the shadow-root disconnect removal all live there,
   * so the generated lane has no second style sink. A descriptor with no
   * `styles` never connects it, so the pre-slice elements allocate it and do
   * nothing else.
   */
  readonly styleScope: CompiledStyleScope;
  /**
   * The ONE element-lifetime ElementInternals record: closed-root discovery and
   * form association share it. Null-safe until a lazy attach needs it.
   */
  readonly internalsRecord: ElementInternalsRecord;
  /** Present only for a form-associated descriptor. */
  form: GeneratedElementForm | null;
  /**
   * Whether a generated region is known to exist at the resolved parent.
   *
   * `unobserved` is the first-connect state. It is observed exactly once from
   * the DOM the platform handed us (light children, or an adopted shadow root's
   * children), then the shell owns this fact. Reconnect never re-infers it from
   * `parent.childNodes`: after `dispose(true)` the root can legally retain
   * foreign nodes that are not a generated region, and treating their presence
   * as SSR input would force a claim that can never match (B2).
   * A `mounted-only` region belongs to a recipe without a claim body. The
   * shell detaches that projection on disconnect so a later connect can mount.
   */
  regionState: RegionState;
  connecting: boolean;
  reflecting: boolean;
  /** The first connect reconciled pre-upgrade own data properties. */
  ownPropertiesReconciled: boolean;
  /** Explicit writes before the first connection win over the server seed. */
  propSeedOverrides: Set<string> | null;
  /**
   * Element-lifetime `onPropertyChange` registrations. The compiled setup
   * registers through the internal `__oe_onPropertyChange` runtime property on
   * the instance host record; the list is cleared with the instance at teardown
   * so a listener never runs after its owner is gone.
   */
  readonly propertyChangeCallbacks: PropertyChangeListener[];
  /**
   * Element-lifetime `onError` handlers (`16b-EB`). The compiled setup
   * registers through the internal `__oe_onError` runtime property on the
   * instance host record; the list is cleared with the instance at teardown so
   * a handler never runs after its owner is gone.
   *
   * An EMPTY list is the pre-`16b-EB` behaviour: every capture point rethrows
   * exactly as it did before this channel existed. The shell does not install a
   * global `window` listener, a scheduler or a retry loop — the capture points
   * are the two places that already had a `try`/`catch` or a dispatch seam
   * (connect/claim, and the `guardUpdate` wrapper around update-phase work).
   */
  readonly errorHandlers: ErrorHandler[];
  /**
   * The one update-phase reporter closure this element hands to generated
   * `guardUpdate` calls, created lazily on first read. It re-reads
   * {@linkcode errorHandlers} at dispatch time, so caching it cannot go stale:
   * a handler registered after a subscription is still honored, and a list
   * cleared by teardown makes the reporter rethrow (the unchanged behaviour).
   */
  errorReporter: ((error: unknown) => void) | null;
  /**
   * The ONE `16b-CTX` context scope of this generated element (`null` until a
   * module that uses the intrinsics asks for it). It is created by the compiled
   * setup through the compiler-private `__oe_context` channel and retained for
   * the element lifetime: the owner-scope tree, the provider intents and the
   * consumer bridges all live there, and the shell drives its connection
   * lifecycle beside the instance/connection scopes.
   */
  context: ReturnType<typeof createGeneratedElementContext> | null;
  readonly features: GeneratedElementFeatures;
}

export const states: WeakMap<HTMLElement, ElementState> = new WeakMap<HTMLElement, ElementState>();

/**
 * Internal shell identity for a declared property the page locked with a
 * non-configurable own data property. `OEIR_` stays out of the exported
 * catalogue (M07-5 record): no `OE_` public code, no snapshot change.
 */
export const PRE_UPGRADE_PROPERTY_LOCKED = 'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED';
/**
 * The platform did not provide `attachInternals` (or the one-shot channel was
 * already consumed outside this shell). A form-associated generated element
 * must fail closed with this code instead of silently claiming form support it
 * does not have.
 */
export const FORM_INTERNALS_UNAVAILABLE = 'OEIR_SHELL_FORM_INTERNALS_UNAVAILABLE';

/** One registered change listener (the env is built by the shell). */
export type PropertyChangeListener = (event: {
  readonly host: HTMLElement;
  readonly signal: AbortSignal;
  readonly states: CustomStateSet;
  readonly name: string;
  readonly value: unknown;
}) => void;

/**
 * One registered `16b-EB` error handler. Registered by the compiled setup
 * through {@linkcode ERROR_HANDLER_PROPERTY}; the shell builds the env at the
 * capture point, because only the shell knows which signal owns the failing
 * phase.
 */
export type ErrorHandler = (env: {
  readonly host: HTMLElement;
  readonly signal: AbortSignal;
  readonly states: CustomStateSet;
  readonly error: unknown;
}) => void;

export function stateOf(element: HTMLElement): ElementState {
  const state = states.get(element);
  if (state === undefined) {
    descriptorError('element has no shell state (constructed outside this module)');
  }
  return state;
}

/** Write one value through the ONE props primitive, without reflection. */
export function writeValue(
  state: ElementState,
  property: NormalizedProperty,
  value: unknown,
): boolean {
  return state.tracked.set(property.name, value);
}

export function rememberPropSeedOverride(state: ElementState, property: NormalizedProperty): void {
  if (isJsonPropertySeedRow(property)) state.propSeedOverrides?.add(property.name);
}

/**
 * A generated class-field initializer restates the declared default; it is not
 * a pre-upgrade assignment (the old facade's `restatesDefault` contract). The
 * shell's property types are primitives, so identity is the whole comparison.
 */
export function restatesDefault(property: NormalizedProperty, value: unknown): boolean {
  // Non-primitive defaults are per-owner materialisations; an own pre-upgrade
  // value is a caller write, never a restated default (no deep compare, no
  // shallow clone, identity preserved).
  if (!isPrimitivePropertyType(property.type)) return false;
  return value === property.defaultValue;
}

// The emitted module forwards this token without observing the shell state
// or the adapters behind it.
declare const propertyFeatureBrand: unique symbol;
export interface GeneratedElementPropertyFeature {
  readonly [propertyFeatureBrand]: true;
}

export interface GeneratedElementLedgerFeature {
  readonly abortInstancePass: (owner: LifetimeScope) => void;
  readonly releaseRetainedChildren: (owner: LifetimeScope) => void;
}

export interface GeneratedElementFeatures {
  readonly form?: typeof GeneratedElementForm;
  readonly context?: typeof createGeneratedElementContext;
  readonly ledger?: GeneratedElementLedgerFeature;
  readonly properties?: GeneratedElementPropertyFeature;
}

export const generatedElementLedger: GeneratedElementLedgerFeature = {
  abortInstancePass,
  releaseRetainedChildren,
};
