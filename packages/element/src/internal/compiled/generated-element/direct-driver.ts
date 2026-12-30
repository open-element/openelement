/** Generic direct-element driver shared by shadow/recipe and dev paths. */
import { OpenElementBase } from '../../../open-element-base.ts';
import { runAllKeepingFirstError } from '../first-error.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { removeNodes } from '../runtime/values.ts';
import { assertGeneratedElementTag } from './descriptor-core.ts';
import {
  deferGeneratedDisconnect,
  finishGeneratedConnection,
  forgetMountOnlyRegion,
  observeGeneratedRegion,
  releaseIgnoringErrors,
  replayFirstGeneratedConnection,
  retainGeneratedInstance,
  type Connecting,
  type RegionState,
} from './driver-ownership.ts';
import type { Projection } from '../runtime/recipe.ts';
import type { GeneratedElement, GeneratedElementConstructor } from './shell.ts';

type Bindings = Readonly<Record<string, unknown>>;
import {
  emptyProps,
  type DirectInstanceHost,
  type DirectDriverOptions,
  type DirectRoot,
  type DirectStyleScope,
  type Project,
  type ResolveRoot,
} from './direct-common.ts';
export type {
  DirectDriverOptions,
  DirectInstanceHost,
  DirectLeafHost,
  DirectProjectOptions,
  DirectPropertySupport,
  DirectRecipeOptions,
  DirectRoot,
  DirectShadowProjectionOptions,
  DirectStyleScope,
  DirectStyleSupport,
  DirectThemeSupport,
  Project,
  ResolveRoot,
} from './direct-common.ts';
export {
  ATTACH_SHADOW_FAILED,
  DSD_NOT_ADOPTED,
  ROOT_MODE_MISMATCH,
  ROOT_OPTION_MISMATCH,
  emptyProps,
  recoveryOptions,
  rootFail,
} from './direct-common.ts';
export type { Projection } from '../runtime/recipe.ts';

export function buildDirectClass<R extends HTMLElement | ShadowRoot>(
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
