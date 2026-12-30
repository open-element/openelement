/** Lean production scalar direct driver (no recipe envelope or generic option shell). */
import { OpenElementBase } from '../../../open-element-base.ts';
import { LifetimeScope } from '../lifetime-scope.ts';
import { getClaimMismatchInfo, isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import {
  releasePreUpgradeCapturesFor,
  replayPreUpgradeCaptures,
} from '../runtime/pre-upgrade-replay-hook.ts';
import type { Projection } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import { assertGeneratedElementTag } from './descriptor-core.ts';
import type {
  DirectDriverOptions,
  DirectLeafHost,
  DirectPropertySupport,
  DirectRoot,
  DirectShadowProjectionOptions,
  ResolveRoot,
} from './direct-common.ts';
import type { GeneratedElement, GeneratedElementConstructor } from './shell.ts';
import type { RecoveryFunction } from './driver-ownership.ts';
import type { GeneratedClaimRecoveryRequest } from './claim-recovery.ts';

type Bindings = Readonly<Record<string, unknown>>;

interface FastPropertySupport {
  readonly a: readonly string[];
  b(element: HTMLElement): void;
  i(constructor: { prototype: HTMLElement }): void;
  f(element: HTMLElement, name: string, value: string | null): void;
  r(element: HTMLElement): void;
  c(element: HTMLElement): {
    readonly p: Bindings;
    readonly v: import('@openelement/protocol/signal').WritableSignal<number>;
  };
}

export interface ScalarDriverOptions
  extends DirectDriverOptions, Pick<DirectShadowProjectionOptions, 'source' | 'mount' | 'claim'> {
  readonly propertySupport: DirectPropertySupport;
  readonly recoverClaim?: RecoveryFunction;
  readonly loadClaimRecovery?: () => Promise<RecoveryFunction>;
}

interface ScalarState<R> {
  root: DirectRoot<R> | null;
  s: 0 | 1 | 2;
  c: 0 | 1 | 2;
  v: boolean;
  i: LifetimeScope | null;
  b: Bindings | null;
  o: LifetimeScope | null;
  p: Projection<Record<string, unknown>> | null;
  n: readonly Node[] | null;
}

let nextRegion = 0;

function release(steps: readonly (() => void)[], rethrow: boolean): void {
  let failed = false;
  let first: unknown;
  for (const step of steps) {
    try {
      step();
    } catch (error) {
      if (!failed) {
        failed = true;
        first = error;
      }
    }
  }
  if (rethrow && failed) throw first;
}

export function buildScalarDirectClass<R extends HTMLElement | ShadowRoot>(
  options: ScalarDriverOptions,
  resolveRoot: ResolveRoot<R>,
): GeneratedElementConstructor {
  assertGeneratedElementTag(options.tag);
  const propertySupport = options.propertySupport as unknown as FastPropertySupport;
  const mount = options.mount;
  const claim = options.claim;
  const createInstance = options.createInstance;
  const recoverClaim = options.recoverClaim;
  const loadClaimRecovery = options.loadClaimRecovery;

  class ScalarElement extends OpenElementBase implements GeneratedElement {
    readonly #state: ScalarState<R> = {
      root: null,
      s: 0,
      c: 0,
      v: false,
      i: null,
      b: null,
      o: null,
      p: null,
      n: null,
    };

    constructor() {
      super();
      propertySupport.b(this);
    }

    connectedCallback(): void {
      const state = this.#state;
      if (state.p !== null || state.c !== 0) return;
      if (typeof this.hasAttribute === 'function') isExpandedLightRootHost(this);
      propertySupport.r(this);
      state.c = 1;
      const hadInstance = state.i !== null;
      let connection: LifetimeScope | null = null;
      let asyncRecovery = false;

      const rollback = (error: unknown): void => {
        const instance = hadInstance ? null : state.i;
        state.o = null;
        state.p = null;
        if (instance !== null) {
          state.i = null;
          state.b = null;
        }
        release([() => connection?.dispose(false), () => instance?.dispose(true)], false);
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

      const finish = (): void => {
        const removed = state.c === 2;
        state.c = 0;
        if (!hadInstance) releasePreUpgradeCapturesFor(this);
        if (removed && state.o) {
          ScalarElement.prototype.disconnectedCallback.call(this);
          if (this.isConnected) ScalarElement.prototype.connectedCallback.call(this);
        }
      };

      try {
        const { root, created } = resolveRoot(this, state);
        if (state.s === 0) {
          state.s = !created && root.childNodes.length > 0 ? 1 : 2;
        }
        const channels = propertySupport.c(this);
        const host = {
          bindings: state.b ?? {},
          props: channels.p,
          propDeps: [channels.v],
          __oe_hostElement: this,
        };
        let instance = state.i;
        if (instance === null) {
          const createdInstance = new LifetimeScope();
          instance = state.i = createdInstance;
          state.b = createInstance?.(createdInstance, host) ?? {};
          host.bindings = state.b ?? {};
        }
        connection = instance.child();

        const project = (
          owner: LifetimeScope,
          target: HTMLElement | ShadowRoot,
          insert: boolean,
        ): Projection<Record<string, unknown>> => {
          const scope = owner.child();
          let nodes: Node[];
          try {
            nodes = insert
              ? mount(scope, host.props, host as unknown as DirectLeafHost)
              : claim(scope, host.props, host as unknown as DirectLeafHost, target);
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
              for (const node of nodes) target.insertBefore(node, null);
            } catch (error) {
              try {
                scope.dispose(true);
              } catch {
                // The insertion error is what surfaces.
              }
              throw error;
            }
          }
          return {
            region: ++nextRegion,
            owner: scope,
            nodes,
            props: {},
            dispose(detach = false) {
              scope.dispose(detach);
            },
          };
        };

        type Pending = {
          readonly error: unknown;
          complete(fn: RecoveryFunction): Projection<Record<string, unknown>>;
        };
        const tryProject = (
          target: R,
          targetInstance: LifetimeScope,
        ): Projection<Record<string, unknown>> | { readonly pending: Pending } => {
          if (state.s === 1) {
            try {
              const projection = project(connection!, target, false);
              state.v = true;
              return projection;
            } catch (error) {
              const info = getClaimMismatchInfo(error);
              if (
                hadInstance ||
                state.v ||
                !target.isConnected ||
                (recoverClaim === undefined && loadClaimRecovery === undefined) ||
                info?.kind !== 'element-tag' ||
                info.where === undefined ||
                info.where === '/0'
              ) {
                throw error;
              }
              const request: GeneratedClaimRecoveryRequest = {
                owner: connection!,
                instance: targetInstance,
                ledger: undefined,
                expectedTag: info.expectedTag ?? '',
                claim: (owner, parent) => project(owner, parent, false),
                mount: (owner, parent) => project(owner, parent, true),
              };
              return {
                pending: {
                  error,
                  complete(fn) {
                    const projection = fn(target, error, request);
                    state.v = true;
                    state.s = 1;
                    return projection;
                  },
                },
              };
            }
          }
          const projection = project(connection!, target, true);
          state.v = true;
          state.s = 1;
          return projection;
        };

        const outcome = tryProject(root, instance);
        const ticket = 'pending' in outcome ? outcome.pending : null;
        const commit = (projection: Projection<Record<string, unknown>>): void => {
          state.o = connection;
          state.p = projection;
          state.n = projection.nodes;
          if (!hadInstance) replayPreUpgradeCaptures(this);
        };
        if (ticket === null) {
          commit(outcome as Projection<Record<string, unknown>>);
        } else if (recoverClaim !== undefined) {
          commit(ticket.complete(recoverClaim));
        } else {
          asyncRecovery = true;
          const loader = loadClaimRecovery!;
          void loader().then(
            (recover) => {
              try {
                commit(ticket.complete(recover));
              } catch (error) {
                failAsync(error);
              } finally {
                finish();
              }
            },
            (error) => {
              failAsync(error);
              finish();
            },
          );
          return;
        }
      } catch (error) {
        rollback(error);
        return;
      } finally {
        if (!asyncRecovery) finish();
      }
    }

    attributeChangedCallback(
      name: string,
      _oldValue: string | null,
      newValue: string | null,
    ): void {
      propertySupport.f(this, name, newValue);
    }

    disconnectedCallback(): void {
      const state = this.#state;
      if (state.c !== 0 && !state.o) {
        state.c = 2;
        return;
      }
      state.c = 0;
      const { p: projection, o: connection } = state;
      state.p = null;
      state.o = null;
      release([() => projection?.dispose(false), () => connection?.dispose(false)], true);
    }

    dispose(detachOwnedNodes = true): void {
      const state = this.#state;
      const { p: projection, o: connection, i: instance, n: ownedNodes } = state;
      state.p = null;
      state.o = null;
      state.i = null;
      state.b = null;
      state.n = null;
      if (detachOwnedNodes && (projection !== null || ownedNodes !== null)) {
        state.s = 2;
      }
      release(
        [
          () => projection?.dispose(detachOwnedNodes),
          () => {
            if (detachOwnedNodes && ownedNodes !== null) removeNodes(ownedNodes);
          },
          () => connection?.dispose(false),
          () => instance?.dispose(detachOwnedNodes),
        ],
        true,
      );
    }
  }

  Object.defineProperty(ScalarElement, 'observedAttributes', {
    configurable: true,
    value: Object.freeze(propertySupport.a),
  });
  Object.defineProperty(ScalarElement, '__oeTag', { value: options.tag });
  propertySupport.i(ScalarElement);
  return ScalarElement;
}
