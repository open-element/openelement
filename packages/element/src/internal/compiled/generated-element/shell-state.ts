/**
 * The generated-element per-instance state and its accessors.
 *
 * `ElementState` is the ONE record the shell's passes share: the props
 * primitive, the retained instance/connection scopes, the projection and owned
 * region, the form/style channels and the per-element feature map.
 */
import { RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { abortInstancePass } from '../runtime/instance-ledger-passes.ts';
import { releaseRetainedChildren } from '../runtime/instance-ledger-retention.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { TrackedProps } from '../runtime/props.ts';
import type { Projection } from '../runtime/recipe.ts';
import type { ElementInternalsRecord, GeneratedRootKind } from './root.ts';
import type { GeneratedElementForm } from './form.ts';
import type { createGeneratedElementContext } from './context.ts';
import { descriptorError } from './descriptor-contract.ts';
import type { NormalizedDescriptor } from './descriptor-contract.ts';
import type { Connecting, RegionState } from './driver-ownership.ts';
import type { GeneratedElementFeatureHooks } from './feature-hooks.ts';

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

/** The privileged style-scope operations used by the generated shell. */
export interface GeneratedElementStyleScope {
  connect(
    root: HTMLElement | ShadowRoot,
    component?: StyleSheetLike | readonly StyleSheetLike[],
  ): void;
  disconnect(): void;
}

/** The style/theme subsystem injected only where a class needs it. */
export interface GeneratedElementStyleFeature {
  readonly base: typeof HTMLElement;
  createScope(): GeneratedElementStyleScope;
  connectTheme(host: HTMLElement): void;
  disconnectTheme(host: HTMLElement): void;
  adopt(
    scope: GeneratedElementStyleScope,
    root: HTMLElement | ShadowRoot,
    constructor: unknown,
    styles: readonly StyleSheetLike[],
    canAdoptDeclared: boolean,
  ): void;
}

declare const internalsFeatureBrand: unique symbol;

/** Opaque token for the ElementInternals capability injected for forms/states/closed roots. */
export interface GeneratedElementInternalsFeature {
  readonly [internalsFeatureBrand]: true;
}

declare const recoveryFeatureBrand: unique symbol;

/** Opaque token for the initial-claim recovery feature. */
export interface GeneratedElementRecoveryFeature {
  readonly [recoveryFeatureBrand]: true;
}

export interface ElementState {
  readonly descriptor: NormalizedDescriptor;
  /**
   * The shell writes to a single tracked props record. Its getters read a
   * shared version signal so effects can track property reads.
   */
  readonly tracked: TrackedProps<Record<string, unknown>>;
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
   * Retained setup bindings from createInstance, or an empty record if omitted.
   * Disconnect preserves them. Teardown and failed first connect clear them.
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
   * Owns stylesheet adoption, readiness and shadow-root disconnect cleanup.
   * Null when the class has no style feature.
   */
  readonly styleScope: GeneratedElementStyleScope | null;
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
  connecting: Connecting;
  reflecting: boolean;
  /** The first connect reconciled pre-upgrade own data properties. */
  ownPropertiesReconciled: boolean;
  /** Explicit writes before the first connection win over the server seed. */
  seedOverrides: Set<string> | null;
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
  /** The injected feature hooks this class was built with. */
  readonly hooks: readonly GeneratedElementFeatureHooks[];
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
    descriptorError(verbose && 'element has no shell state (constructed outside this module)');
  }
  return state;
}

// The emitted module forwards this token without observing the shell state
// or the adapters behind it.
declare const propertyFeatureBrand: unique symbol;
export interface GeneratedElementPropertyFeature {
  readonly [propertyFeatureBrand]: true;
}

interface GeneratedElementLedgerFeature {
  readonly abortInstancePass: (owner: LifetimeScope) => void;
  readonly releaseRetainedChildren: (owner: LifetimeScope) => void;
}

export interface GeneratedElementFeatures {
  readonly form?: typeof GeneratedElementForm;
  readonly context?: typeof createGeneratedElementContext;
  readonly ledger?: GeneratedElementLedgerFeature;
  readonly properties?: GeneratedElementPropertyFeature;
  readonly styles?: GeneratedElementStyleFeature;
  readonly internals?: GeneratedElementInternalsFeature;
  readonly recovery?: GeneratedElementRecoveryFeature;
}

export const generatedElementLedger: GeneratedElementLedgerFeature = {
  abortInstancePass,
  releaseRetainedChildren,
};
