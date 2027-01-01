/** Property-free production direct driver shared by the leaf and scalar factories. */
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { OpenElementBase } from '../../../open-element-base.ts';
import { ScopeCore } from '../scope-core.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { settlePreUpgradeCaptures } from '../runtime/pre-upgrade-replay-hook.ts';
import type { Projection } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import type {
  DirectDriverOptions,
  DirectLeafHost,
  DirectRoot,
  DirectShadowProjectionOptions,
  ResolveRoot,
} from './direct-common.ts';
import type { GeneratedElement, GeneratedElementConstructor } from './shell.ts';

type Bindings = Readonly<Record<string, unknown>>;

export interface LeafChannel {
  readonly props: Bindings;
  readonly propDeps: readonly import('@openelement/protocol/signal').SignalLike<unknown>[];
  readonly version?: import('@openelement/protocol/signal').WritableSignal<number>;
}

export type DirectRecover = (
  root: HTMLElement | ShadowRoot,
  cause: unknown,
  owner: ScopeCore,
  instance: ScopeCore | null,
  project: (
    owner: ScopeCore,
    target: HTMLElement | ShadowRoot,
    insert: boolean,
  ) => Projection<Record<string, unknown>>,
) => Projection<Record<string, unknown>>;

export interface LeafDriverOptions
  extends
    Pick<DirectDriverOptions, 'tag' | 'createInstance' | 'delegatesFocus'>,
    Pick<DirectShadowProjectionOptions, 'source' | 'mount' | 'claim'> {}

/** Options shared by the property-free production direct clients. */
export type DirectLeafClientOptions = Omit<
  DirectShadowProjectionOptions,
  'styleSupport' | 'themeSupport' | 'propertySupport'
>;

interface LeafState<R> {
  root: DirectRoot<R> | null;
  s: 0 | 1 | 2 | 3;
  c: 0 | 1 | 2;
  i: ScopeCore | null;
  b: Bindings | null;
  o: ScopeCore | null;
  p: ScopeCore | null;
  n: readonly Node[] | null;
}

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

export function buildLeafDirectClass<R extends HTMLElement | ShadowRoot>(
  options: LeafDriverOptions,
  resolveRoot: ResolveRoot<R>,
): GeneratedElementConstructor {
  const { tag, mount, claim, createInstance } = options;

  class LeafElement extends OpenElementBase implements GeneratedElement {
    static readonly __oeTag = tag;
    declare props: Bindings;
    declare propDeps: readonly import('@openelement/protocol/signal').SignalLike<unknown>[];
    declare version?: import('@openelement/protocol/signal').WritableSignal<number>;
    readonly #state: LeafState<R> = {
      root: null,
      s: 0,
      c: 0,
      i: null,
      b: null,
      o: null,
      p: null,
      n: null,
    };

    /** Scalar subclasses override to reconcile their pre-upgrade properties. */
    declare reconcile?: () => void;

    connectedCallback(): void {
      const state = this.#state;
      if (state.p || state.c) return;
      this.reconcile?.();
      state.c = 1;
      const hadInstance = state.i !== null;
      let connection: ScopeCore | null = null;
      let asyncRecovery = false;

      const rollback = (): void => {
        const instance = hadInstance ? null : state.i;
        state.o = state.p = null;
        if (instance !== null) state.i = state.b = null;
        release([() => connection?.dispose(false), () => instance?.dispose(true)], false);
      };
      const finish = (): void => {
        const removed = state.c === 2;
        state.c = 0;
        if (!hadInstance) settlePreUpgradeCaptures(this, true);
        if (removed && state.o) {
          this.disconnectedCallback();
          if (this.isConnected) this.connectedCallback();
        }
      };

      try {
        const { root, created } = resolveRoot(this, state);
        if (state.s === 0) state.s = !created && root.childNodes.length > 0 ? 1 : 2;
        const host = {
          bindings: state.b ?? {},
          props: this.props,
          propDeps: this.propDeps,
          retained: state.n,
          propsChanged: this.version,
          __oe_hostElement: this,
        };
        let instance = state.i;
        if (instance === null) {
          instance = state.i = new ScopeCore();
          state.b = createInstance?.(instance as never, host) ?? {};
          host.bindings = state.b;
        }
        connection = instance.child();

        const project = (
          owner: ScopeCore,
          target: HTMLElement | ShadowRoot,
          insert: boolean,
        ): Projection<Record<string, unknown>> => {
          const scope = owner.child();
          let nodes: Node[];
          try {
            nodes = insert
              ? mount(scope as never, host.props, host as unknown as DirectLeafHost)
              : claim(scope as never, host.props, host as unknown as DirectLeafHost, target);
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
          return [nodes, scope] as unknown as Projection<Record<string, unknown>>;
        };

        const commit = (projection: Projection<Record<string, unknown>>): void => {
          const [nodes, scope] = projection as unknown as [Node[], ScopeCore];
          state.o = connection;
          state.p = scope;
          state.n = nodes;
          if (!hadInstance) settlePreUpgradeCaptures(this, false);
        };

        if (state.s & 1) {
          try {
            const projection = project(connection, root, false);
            state.s = 3;
            commit(projection);
          } catch (error) {
            const message = error instanceof Error ? error.message : '';
            if (
              hadInstance ||
              state.s !== 1 ||
              !root.isConnected ||
              !/^OEIR_LEAF_CLAIM_MISMATCH: expected element '[^']+' at \/(?!0(?: |$))/.test(message)
            ) {
              throw error;
            }
            asyncRecovery = true;
            void (loadGeneratedClaimRecovery as unknown as () => Promise<DirectRecover>)()
              .then((recover) => {
                const projection = recover(root, error, connection!, instance, project);
                state.s = 3;
                commit(projection);
              })
              .catch((uncaught) => {
                rollback();
                queueMicrotask(() => {
                  throw uncaught;
                });
              })
              .finally(finish);
            return;
          }
        } else {
          const projection = project(connection, root, true);
          state.s = 3;
          commit(projection);
        }
      } catch (error) {
        rollback();
        throw error;
      } finally {
        if (!asyncRecovery) finish();
      }
    }

    disconnectedCallback(): void {
      const state = this.#state;
      if (state.c !== 0 && !state.o) {
        state.c = 2;
        return;
      }
      state.c = 0;
      const { p: projection, o: connection } = state;
      state.p = state.o = null;
      release([() => projection?.dispose(false), () => connection?.dispose(false)], true);
    }

    dispose(detachOwnedNodes = true): void {
      const state = this.#state;
      const { p: projection, o: connection, i: instance, n: ownedNodes } = state;
      state.p = state.o = state.i = state.b = state.n = null;
      if (detachOwnedNodes && (projection !== null || ownedNodes !== null)) state.s = 2;
      release(
        [
          () =>
            projection !== null
              ? projection.dispose(detachOwnedNodes)
              : detachOwnedNodes && ownedNodes !== null && removeNodes(ownedNodes),
          () => connection?.dispose(false),
          () => instance?.dispose(detachOwnedNodes),
        ],
        true,
      );
    }
  }

  return LeafElement;
}

export function rootFail(code: string, cause?: Error): never {
  throw frameworkError(code, code, { phase: 'csr', cause });
}

const lightRoot: ResolveRoot<HTMLElement> = (host, state) => {
  if (state.root === null) {
    isExpandedLightRootHost(host);
    if (host.shadowRoot !== null) {
      throw frameworkError(
        'OEIR_SHELL_ROOT_MODE_MISMATCH',
        RUNTIME_MESSAGES_ENABLED
          ? '[generated-element] light root found a shadow root'
          : 'OEIR_SHELL_ROOT_MODE_MISMATCH',
        { phase: 'csr' },
      );
    }
    state.root = { root: host, created: false };
  }
  return state.root;
};

export function resolveOpenRootScalar(
  host: HTMLElement,
  delegatesFocus: boolean,
): DirectRoot<ShadowRoot> {
  if (host.querySelector(':scope>template[shadowrootmode]')) {
    rootFail('OEIR_SHELL_DSD_NOT_ADOPTED');
  }
  const existing = host.shadowRoot;
  if (existing) {
    if (existing.mode !== 'open') rootFail('OEIR_SHELL_ROOT_MODE_MISMATCH');
    if (existing.delegatesFocus !== delegatesFocus) {
      rootFail('OEIR_SHELL_ROOT_OPTION_MISMATCH');
    }
    if (existing.customElementRegistry === null) {
      const outer = host.customElementRegistry;
      if (outer && outer !== host.ownerDocument.defaultView?.customElements) {
        outer.initialize(existing);
      }
    }
    return { root: existing, created: false };
  }
  try {
    return {
      root: host.attachShadow({
        mode: 'open',
        delegatesFocus,
        customElementRegistry: host.customElementRegistry,
      }),
      created: true,
    };
  } catch (error) {
    rootFail('OEIR_SHELL_ATTACH_SHADOW_FAILED', error as Error);
  }
}

/** Production property-free light-root direct client. */
export function createDirectLightClient(
  options: DirectLeafClientOptions,
): GeneratedElementConstructor {
  return buildLeafDirectClass(options, lightRoot);
}

/** Production property-free unstyled shadow direct client. */
export function createDirectShadowClientLean(
  options: DirectLeafClientOptions,
): GeneratedElementConstructor {
  const delegatesFocus = options.delegatesFocus === true;
  const ctor = buildLeafDirectClass(
    options,
    (host, state) => (state.root ??= resolveOpenRootScalar(host, delegatesFocus)),
  );
  if (delegatesFocus) {
    (ctor as unknown as { delegatesFocus?: boolean }).delegatesFocus = true;
  }
  return ctor;
}
