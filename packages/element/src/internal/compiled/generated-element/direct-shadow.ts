/** Activation driver for compiler-proven leaves with no host channels. */
import type { WritableSignal } from '@openelement/protocol/signal';
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { OpenElementBase } from '../../../open-element-base.ts';
import { runAllKeepingFirstError } from '../first-error.ts';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { beginClaimNamespacePass, endClaimNamespacePass } from '../runtime/claim-pass.ts';
import type { Projection } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import { assertGeneratedElementTag, assertGeneratedLightFocus } from './descriptor-core.ts';
import {
  deferGeneratedDisconnect,
  finishGeneratedConnection,
  forgetMountOnlyRegion,
  observeGeneratedRegion,
  prepareGeneratedRegion,
  prepareRecoveringRegion,
  type Connecting,
  type RecoveryFunction,
  type RecoveringRegionOutcome,
  type RegionState,
  releaseIgnoringErrors,
  replayFirstGeneratedConnection,
  retainGeneratedInstance,
} from './driver-ownership.ts';
import type { GeneratedElement, GeneratedElementConstructor } from './shell.ts';

type Bindings = Readonly<Record<string, unknown>>;

/**
 * Optional scalar-property runtime supplied by the production scalar factories.
 * Keeping it behind this interface lets the lean direct driver stay free of the
 * scalar descriptor/property-conversion modules when an island declares no
 * props.
 */
export interface DirectPropertySupport {
  readonly attributes: readonly string[];
  attach(element: HTMLElement): void;
  install(constructor: { prototype: HTMLElement }): void;
  applyAttribute(element: HTMLElement, name: string, value: string | null): void;
  reconcile(element: HTMLElement): void;
  channels(element: HTMLElement): {
    readonly props: Bindings;
    readonly version: WritableSignal<number>;
    readonly propDepsFor: unknown;
  };
}

export interface DirectInstanceHost {
  readonly props: Bindings;
  readonly propsChanged?: unknown;
  readonly propDepsFor?: unknown;
  readonly __oe_hostElement?: HTMLElement;
  readonly __oe_states?: undefined;
}

export interface DirectStyleScope {
  disconnect(): void;
}

export interface DirectStyleSupport {
  connect(
    current: DirectStyleScope | null,
    constructor: unknown,
    root: HTMLElement | ShadowRoot,
    canAdoptDeclared: boolean,
  ): DirectStyleScope | null;
}

export interface DirectThemeSupport {
  connect(host: HTMLElement): void;
  disconnect(host: HTMLElement): void;
}

export interface DirectDriverOptions {
  readonly tag: string;
  readonly delegatesFocus?: boolean;
  readonly createInstance?: (owner: LifetimeScope, host?: DirectInstanceHost) => Bindings;
  readonly recoverClaim?: RecoveryFunction;
  readonly loadClaimRecovery?: () => Promise<RecoveryFunction>;
  readonly propertySupport?: DirectPropertySupport;
  readonly styleSupport?: DirectStyleSupport;
  readonly themeSupport?: DirectThemeSupport;
}

export interface DirectRecipeOptions extends DirectDriverOptions {
  readonly createRecipe: (
    owner: LifetimeScope,
    host: {
      readonly bindings: Bindings;
      readonly props: Bindings;
      readonly retained: readonly Node[] | null;
      readonly propsChanged?: unknown;
      readonly propDepsFor?: unknown;
      readonly __oe_hostElement: HTMLElement;
      readonly __oe_states?: undefined;
    },
  ) => import('../runtime/recipe.ts').Recipe<Record<string, unknown>>;
}

export interface DirectLeafHost {
  readonly bindings: Bindings;
  readonly props: Bindings;
  readonly propDeps: readonly unknown[];
  readonly propDepsFor?: unknown;
  readonly propsChanged?: unknown;
  readonly retained: readonly Node[] | null;
  readonly __oe_hostElement: HTMLElement;
  readonly __oe_states?: undefined;
}

export interface DirectShadowProjectionOptions extends DirectDriverOptions {
  readonly source: string;
  readonly mount: (owner: LifetimeScope, props: Bindings, host: DirectLeafHost) => Node[];
  readonly claim: (
    owner: LifetimeScope,
    props: Bindings,
    host: DirectLeafHost,
    root: HTMLElement | ShadowRoot,
  ) => Node[];
}

const emptyProps: Bindings = Object.freeze(Object.create(null));

type DirectRoot<R> = {
  readonly kind: 'light' | 'open';
  readonly root: R;
  readonly created: boolean;
};
type ResolveRoot<R> = (host: HTMLElement, state: { root: DirectRoot<R> | null }) => DirectRoot<R>;
interface DirectProjectOptions {
  readonly allowRecovery: boolean;
  readonly instance: LifetimeScope | null;
  readonly element: HTMLElement;
}

type Project<R> = (
  state: {
    readonly bindings: Bindings | null;
    readonly ownedNodes: readonly Node[] | null;
    regionState: RegionState;
  },
  owner: LifetimeScope,
  root: R,
  projection: DirectProjectOptions,
) => RecoveringRegionOutcome;

let nextDirectRegion = 1;

/**
 * Project one compiler-generated direct leaf without the generic recipe
 * envelope: the production direct graph already owns its definition/projection
 * site, so this keeps the region identity, cleanup ownership, claim namespace
 * pass and rollback semantics without pulling `recipe.ts`, lineage or the
 * runtime probes into the shared runtime chunk.
 */
function projectOwnGeneratedLeaf(
  owner: LifetimeScope,
  _source: string,
  createNodes: (owner: LifetimeScope) => Node[],
  parent: Node,
  insert: boolean,
): Projection<Record<string, never>> {
  const scope = owner.child();
  let nodes: Node[];
  try {
    if (!insert && RUNTIME_MESSAGES_ENABLED) beginClaimNamespacePass();
    try {
      nodes = createNodes(scope);
    } finally {
      if (!insert && RUNTIME_MESSAGES_ENABLED) endClaimNamespacePass();
    }
  } catch (error) {
    try {
      scope.dispose(insert);
    } catch {
      // The construction error is what surfaces.
    }
    throw error;
  }
  scope.addRangeCleanup(() => removeNodes(nodes));
  if (insert) {
    try {
      for (const node of nodes) parent.insertBefore(node, null);
    } catch (error) {
      try {
        scope.dispose(true);
      } catch {
        // The insertion error is what surfaces.
      }
      throw error;
    }
  }
  let disposed = false;
  return Object.freeze({
    region: nextDirectRegion++,
    owner: scope,
    nodes,
    props: {} as Record<string, never>,
    dispose(detachOwnedNodes = false): void {
      if (disposed) return;
      disposed = true;
      scope.dispose(detachOwnedNodes);
    },
  });
}

const ROOT_MODE_MISMATCH = 'OEIR_SHELL_ROOT_MODE_MISMATCH';
const ROOT_OPTION_MISMATCH = 'OEIR_SHELL_ROOT_OPTION_MISMATCH';
const ATTACH_SHADOW_FAILED = 'OEIR_SHELL_ATTACH_SHADOW_FAILED';
const DSD_NOT_ADOPTED = 'OEIR_SHELL_DSD_NOT_ADOPTED';

function rootFail(code: string, detail?: string, cause?: Error): never {
  throw frameworkError(
    code,
    RUNTIME_MESSAGES_ENABLED ? `[generated-element] ${detail ?? code}` : code,
    { phase: 'csr', cause },
  );
}

const lightRoot: ResolveRoot<HTMLElement> = (host, state) => {
  if (state.root === null) {
    if (host.shadowRoot !== null) rootFail(ROOT_MODE_MISMATCH, 'light root found a shadow root');
    state.root = { kind: 'light', root: host, created: false };
  }
  return state.root;
};

function resolveOpenRootDirect(
  host: HTMLElement,
  delegatesFocus: boolean,
): DirectRoot<ShadowRoot> & { readonly kind: 'open' } {
  for (let child = host.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (
      child.localName === 'template' &&
      child.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
      child.hasAttribute('shadowrootmode')
    ) {
      rootFail(DSD_NOT_ADOPTED, 'a direct child template[shadowrootmode] was not adopted');
    }
  }
  const existing = host.shadowRoot;
  const local = (
    host.constructor as { __oeScopedElements?: Record<string, CustomElementConstructor> }
  ).__oeScopedElements;
  let registry = host.customElementRegistry;
  if (local) {
    registry = new CustomElementRegistry();
    for (const [tag, constructor] of Object.entries(local)) {
      try {
        registry.define(tag, constructor);
      } catch (error) {
        rootFail(ROOT_OPTION_MISMATCH, 'invalid scoped definition', error as Error);
      }
    }
  }
  if (existing !== null) {
    if (existing.mode !== 'open') rootFail(ROOT_MODE_MISMATCH, 'descriptor requests an open root');
    if ((existing.delegatesFocus === true) !== delegatesFocus) {
      rootFail(ROOT_OPTION_MISMATCH, 'delegatesFocus mismatch on existing root');
    }
    if (local) {
      if (existing.customElementRegistry !== null) {
        rootFail(ROOT_OPTION_MISMATCH, 'scoped owner needs a deferred declarative root');
      }
      registry!.initialize(existing);
    } else if (existing.customElementRegistry === null) {
      const outer = host.customElementRegistry;
      if (!outer || outer === host.ownerDocument.defaultView?.customElements) {
        rootFail(ROOT_OPTION_MISMATCH, 'initialize the scoped registry before claim');
      }
      outer.initialize(existing);
    }
    return { kind: 'open', root: existing, created: false };
  }
  try {
    const root = host.attachShadow({
      mode: 'open',
      delegatesFocus,
      customElementRegistry: registry,
    });
    return { kind: 'open', root, created: true };
  } catch (error) {
    return rootFail(
      ATTACH_SHADOW_FAILED,
      'attachShadow failed',
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}

export function createDirectLightElementClassBase(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  assertGeneratedLightFocus(options.delegatesFocus);
  return buildDirectClass(options, lightRoot, recipeProjection(options));
}

export function createDirectShadowElementClassBase(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  return buildOpenClass(options, recipeProjection(options));
}

function recipeProjection(options: DirectRecipeOptions): Project<HTMLElement | ShadowRoot> {
  return (state, owner, root, projection) => {
    const channels = options.propertySupport?.channels(projection.element);
    const host = {
      retained: state.ownedNodes,
      bindings: state.bindings!,
      props: channels?.props ?? emptyProps,
      ...(channels === undefined
        ? {}
        : { propsChanged: channels.version, propDepsFor: channels.propDepsFor }),
      __oe_hostElement: projection.element,
      __oe_states: undefined,
    };
    const recipe = options.createRecipe(owner, host);
    return prepareGeneratedRegion(state, owner, recipe, root, {
      allowRecovery: projection.allowRecovery,
      instance: projection.instance,
      ...recoveryOptions(options),
    });
  };
}

function buildOpenClass(
  options: DirectDriverOptions,
  project: Project<ShadowRoot>,
): GeneratedElementConstructor {
  const delegatesFocus = options.delegatesFocus === true;
  const ctor = buildDirectClass<ShadowRoot>(
    options,
    (host, state) => {
      const resolved = (state.root ??= resolveOpenRootDirect(host, delegatesFocus));
      return resolved;
    },
    project,
  );
  if (delegatesFocus)
    Object.defineProperty(ctor, 'delegatesFocus', { configurable: true, value: true });
  return ctor;
}

/** The compiler supplies the same mount and claim bodies without a Recipe envelope. */
export function createDirectShadowElementClassWithProjectionBase(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  return buildProjectionClass(options);
}

export function createDirectShadowClientLean(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  return buildProjectionClass(
    options.loadClaimRecovery === undefined && options.recoverClaim === undefined
      ? { ...options, loadClaimRecovery: loadGeneratedClaimRecovery }
      : options,
  );
}

function recoveryOptions(
  options: DirectDriverOptions,
): { recover?: RecoveryFunction } | { loadRecover?: () => Promise<RecoveryFunction> } {
  return options.recoverClaim !== undefined
    ? { recover: options.recoverClaim }
    : options.loadClaimRecovery !== undefined
      ? { loadRecover: options.loadClaimRecovery }
      : {};
}

function rawProjection(options: DirectShadowProjectionOptions): Project<HTMLElement | ShadowRoot> {
  const { source, mount, claim } = options;
  return (state, owner, root, projection) => {
    const host = () => {
      const channels = options.propertySupport?.channels(projection.element);
      const props = channels?.props ?? emptyProps;
      return {
        retained: state.ownedNodes,
        bindings: state.bindings!,
        props,
        propDeps: channels === undefined ? [] : [channels.version],
        ...(channels === undefined
          ? {}
          : { propsChanged: channels.version, propDepsFor: channels.propDepsFor }),
        __oe_hostElement: projection.element,
        __oe_states: undefined,
      };
    };
    const leafProjection = (
      projectionOwner: LifetimeScope,
      target: HTMLElement | ShadowRoot,
      insert: boolean,
    ) =>
      projectOwnGeneratedLeaf(
        projectionOwner,
        source,
        (scope) => {
          const current = host();
          return insert
            ? mount(scope, current.props, current)
            : claim(scope, current.props, current, target);
        },
        target,
        insert,
      ) as unknown as Projection<Record<string, unknown>>;
    // Route the direct leaf through the same recovery gate the full shell
    // class uses: an initial SSR claim mismatch gets local subtree repair /
    // host remount + telemetry instead of leaving half-claimed DOM. The
    // projection stays on `projectOwnGeneratedLeaf` (no recipe construction),
    // so the direct-only graph keeps its smaller closure.
    return prepareRecoveringRegion(
      state,
      owner,
      root,
      {
        canClaim: true,
        claim: (claimOwner, target) => leafProjection(claimOwner, target, false),
        mount: (mountOwner, target) => leafProjection(mountOwner, target, true),
      },
      {
        allowRecovery: projection.allowRecovery,
        instance: projection.instance,
        ...recoveryOptions(options),
      },
    );
  };
}

function buildProjectionClass(options: DirectShadowProjectionOptions): GeneratedElementConstructor {
  return buildOpenClass(options, rawProjection(options) as Project<ShadowRoot>);
}

/** Light-root production direct leaf driver (raw mount/claim projection). */
export function createDirectLightClientBase(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  assertGeneratedLightFocus(options.delegatesFocus);
  return buildDirectClass(options, lightRoot, rawProjection(options));
}

function buildDirectClass<R extends HTMLElement | ShadowRoot>(
  options: DirectDriverOptions,
  resolveRoot: ResolveRoot<R>,
  project: Project<R>,
): GeneratedElementConstructor {
  assertGeneratedElementTag(options.tag);
  const propertySupport = options.propertySupport;
  const styleSupport = options.styleSupport;
  const themeSupport = options.themeSupport;

  class DirectElement extends OpenElementBase implements GeneratedElement {
    readonly #state = {
      root: null as DirectRoot<R> | null,
      styleScope: null as DirectStyleScope | null,
      regionState: 'unobserved' as RegionState,
      connecting: false as Connecting,
      instance: null as LifetimeScope | null,
      bindings: null as Bindings | null,
      connection: null as LifetimeScope | null,
      projection: null as Projection<Record<string, unknown>> | null,
      ownedNodes: null as readonly Node[] | null,
    };

    constructor() {
      super();
      propertySupport?.attach(this);
    }

    connectedCallback(): void {
      const state = this.#state;
      if (state.projection !== null || state.connecting) return;
      if (typeof this.hasAttribute === 'function') isExpandedLightRootHost(this);
      propertySupport?.reconcile(this);
      themeSupport?.connect(this);
      state.connecting = true;
      const hadInstance = state.instance !== null;
      let connection: LifetimeScope | null = null;
      let asyncRecovery = false;

      const rollback = (error: unknown): void => {
        const projection = state.projection;
        const detach = forgetMountOnlyRegion(state, projection);
        state.connection = null;
        state.projection = null;
        const instance = hadInstance ? null : state.instance;
        if (instance !== null) {
          state.instance = null;
          state.bindings = null;
        }
        releaseIgnoringErrors([
          () => state.styleScope?.disconnect(),
          () => {
            if (detach) projection?.dispose(true);
          },
          () => connection?.dispose(false),
          () => instance?.dispose(true),
        ]);
        throw error;
      };

      const failAsync = (error: unknown): void => {
        try {
          rollback(error);
        } catch (uncaught) {
          queueMicrotask(() => {
            throw uncaught;
          });
        }
      };

      try {
        const { root, kind, created } = resolveRoot(this, state);
        if (styleSupport !== undefined) {
          state.styleScope = styleSupport.connect(
            state.styleScope,
            this.constructor,
            root,
            kind === 'light' || created,
          );
        }
        observeGeneratedRegion(state, root, !created);
        const channels = propertySupport?.channels(this);
        const instanceHost: DirectInstanceHost = {
          props: channels?.props ?? emptyProps,
          ...(channels === undefined
            ? {}
            : { propsChanged: channels.version, propDepsFor: channels.propDepsFor }),
          __oe_hostElement: this,
          __oe_states: undefined,
        };
        const instance = retainGeneratedInstance(
          state,
          (owner) => options.createInstance?.(owner, instanceHost) ?? {},
        );
        connection = instance.child();
        const outcome = project(state, connection, root, {
          allowRecovery: !hadInstance,
          instance,
          element: this,
        });
        const commit = (projection: Projection<Record<string, unknown>>): void => {
          state.connection = connection;
          state.projection = projection;
          state.ownedNodes = projection.nodes;
          replayFirstGeneratedConnection(this, hadInstance);
        };
        if (outcome.recovery === null) {
          commit(outcome.projection);
        } else if (options.recoverClaim !== undefined) {
          commit(outcome.recovery.complete(options.recoverClaim));
        } else {
          asyncRecovery = true;
          const ticket = outcome.recovery;
          const loader = options.loadClaimRecovery!;
          const finishAsync = (): void => {
            finishGeneratedConnection(this, state, hadInstance, DirectElement.prototype);
          };
          void loader().then(
            (recover) => {
              try {
                commit(ticket.complete(recover));
              } catch (error) {
                failAsync(error);
              } finally {
                finishAsync();
              }
            },
            (error) => {
              failAsync(error);
              finishAsync();
            },
          );
          return;
        }
      } catch (error) {
        rollback(error);
        return;
      } finally {
        if (!asyncRecovery) {
          finishGeneratedConnection(this, state, hadInstance, DirectElement.prototype);
        }
      }
    }

    attributeChangedCallback(
      name: string,
      _oldValue: string | null,
      newValue: string | null,
    ): void {
      propertySupport?.applyAttribute(this, name, newValue);
    }

    disconnectedCallback(): void {
      themeSupport?.disconnect(this);
      const state = this.#state;
      if (deferGeneratedDisconnect(state)) return;
      const { projection, connection } = state;
      const detach = forgetMountOnlyRegion(state, projection);
      state.projection = null;
      state.connection = null;
      runAllKeepingFirstError([
        () => state.styleScope?.disconnect(),
        () => projection?.dispose(detach),
        () => connection?.dispose(false),
      ]);
    }

    dispose(detachOwnedNodes = true): void {
      const state = this.#state;
      const { projection, connection, instance, ownedNodes } = state;
      state.projection = null;
      state.connection = null;
      state.instance = null;
      state.bindings = null;
      state.ownedNodes = null;
      if (detachOwnedNodes && (projection !== null || ownedNodes !== null)) {
        state.regionState = 'absent';
      }
      runAllKeepingFirstError([
        () => state.styleScope?.disconnect(),
        () => projection?.dispose(detachOwnedNodes),
        () => {
          if (detachOwnedNodes && ownedNodes !== null) removeNodes(ownedNodes);
        },
        () => connection?.dispose(false),
        () => instance?.dispose(detachOwnedNodes),
      ]);
    }
  }

  Object.defineProperty(DirectElement, 'observedAttributes', {
    configurable: true,
    value: Object.freeze(propertySupport?.attributes ?? []),
  });
  Object.defineProperty(DirectElement, '__oeTag', { value: options.tag });
  propertySupport?.install(DirectElement);
  return DirectElement;
}
