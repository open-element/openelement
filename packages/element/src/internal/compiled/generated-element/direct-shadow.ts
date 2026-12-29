/** Activation driver for compiler-proven leaves with no host channels. */
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { OpenElementBase } from '../../../open-element-base.ts';
import { CompiledStyleScope, themeHosts } from '../../../open-element-styles.ts';
import { runAllKeepingFirstError } from '../first-error.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { projectOwnGeneratedLeaf, type Projection, type Recipe } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import { recoverGeneratedClaim } from './claim-recovery.ts';
import {
  assertGeneratedElementTag,
  assertGeneratedLightFocus,
  normalizeGeneratedStyles,
} from './descriptor-core.ts';
import {
  generatedClientStyles,
  deferGeneratedDisconnect,
  finishGeneratedConnection,
  forgetMountOnlyRegion,
  observeGeneratedRegion,
  projectGeneratedRegion,
  projectRecoveringRegion,
  type Connecting,
  type RegionState,
  releaseIgnoringErrors,
  replayFirstGeneratedConnection,
  retainGeneratedInstance,
} from './driver-ownership.ts';
import {
  assertGeneratedLightRoot,
  assertGeneratedRootOptions,
  resolveGeneratedOpenRoot,
} from './root.ts';
import type { GeneratedElement, GeneratedElementConstructor } from './shell.ts';

type Bindings = Readonly<Record<string, unknown>>;

interface DirectDriverOptions {
  readonly tag: string;
  readonly delegatesFocus?: boolean;
  readonly styles?: readonly StyleSheetLike[];
  readonly createInstance?: (owner: LifetimeScope) => Bindings;
}

interface DirectRecipeOptions extends DirectDriverOptions {
  readonly createRecipe: (
    owner: LifetimeScope,
    host: { readonly bindings: Bindings; readonly props: Bindings },
  ) => Recipe<Record<string, unknown>>;
}

interface DirectLeafHost {
  readonly bindings: Bindings;
  readonly propDeps: readonly never[];
}

interface DirectShadowProjectionOptions extends DirectDriverOptions {
  readonly source: string;
  readonly mount: (owner: LifetimeScope, props: Bindings, host: DirectLeafHost) => Node[];
  readonly claim: (
    owner: LifetimeScope,
    props: Bindings,
    host: DirectLeafHost,
    root: ShadowRoot,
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
) => Projection<Record<string, unknown>>;

const lightRoot: ResolveRoot<HTMLElement> = (host, state) => {
  if (state.root === null) {
    assertGeneratedLightRoot(host);
    state.root = { kind: 'light', root: host, created: false };
  }
  return state.root;
};

export function createDirectLightElementClass(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  assertGeneratedLightFocus(options.delegatesFocus);
  return buildDirectClass(options, lightRoot, recipeProjection(options), directStyles);
}

export function createDirectShadowElementClass(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  return buildOpenClass(options, recipeProjection(options), directStyles);
}

function recipeProjection(options: DirectRecipeOptions): Project<HTMLElement | ShadowRoot> {
  return (state, owner, root, projection) => {
    const host = {
      retained: state.ownedNodes,
      bindings: state.bindings!,
      props: emptyProps,
    };
    const recipe = options.createRecipe(owner, host);
    return projectGeneratedRegion(state, owner, recipe, root, {
      allowRecovery: projection.allowRecovery,
      instance: projection.instance,
      recover: recoverGeneratedClaim,
    });
  };
}

function buildOpenClass(
  options: DirectDriverOptions,
  project: Project<ShadowRoot>,
  styles?: typeof directStyles,
): GeneratedElementConstructor {
  const delegatesFocus = options.delegatesFocus === true;
  const ctor = buildDirectClass<ShadowRoot>(
    options,
    (host, state) => {
      const resolved = (state.root ??= resolveGeneratedOpenRoot(host, delegatesFocus));
      assertGeneratedRootOptions(resolved.root, 'open', delegatesFocus);
      return resolved;
    },
    project,
    styles,
  );
  if (delegatesFocus)
    Object.defineProperty(ctor, 'delegatesFocus', { configurable: true, value: true });
  return ctor;
}

/** The compiler supplies the same mount and claim bodies without a Recipe envelope. */
export function createDirectShadowElementClassWithProjection(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  return buildProjectionClass(options, directStyles);
}

export function createDirectShadowClient(
  options: Omit<DirectShadowProjectionOptions, 'styles'>,
): GeneratedElementConstructor {
  return buildProjectionClass(options);
}

function buildProjectionClass(
  options: DirectShadowProjectionOptions,
  styles?: typeof directStyles,
): GeneratedElementConstructor {
  const { source, mount, claim } = options;
  return buildOpenClass(
    options,
    (state, owner, root, projection) => {
      const host = () => ({
        retained: state.ownedNodes,
        bindings: state.bindings!,
        propDeps: [] as const,
      });
      const leafProjection = (
        projectionOwner: LifetimeScope,
        target: HTMLElement | ShadowRoot,
        insert: boolean,
      ) =>
        projectOwnGeneratedLeaf(
          projectionOwner,
          source,
          (scope) =>
            insert
              ? mount(scope, emptyProps, host())
              : claim(scope, emptyProps, host(), target as ShadowRoot),
          target,
          insert,
        ) as unknown as Projection<Record<string, unknown>>;
      // Route the direct leaf through the same recovery gate the full shell
      // class uses: an initial SSR claim mismatch gets local subtree repair /
      // host remount + telemetry instead of leaving half-claimed DOM. The
      // projection stays on `projectOwnGeneratedLeaf` (no recipe construction),
      // so the direct-only graph keeps its smaller closure.
      return projectRecoveringRegion(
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
          recover: recoverGeneratedClaim,
        },
      );
    },
    styles,
  );
}

function directStyles(options: DirectDriverOptions) {
  const styles = normalizeGeneratedStyles(options.styles);
  return (
    state: { styleScope: CompiledStyleScope | null },
    ctor: unknown,
    root: HTMLElement | ShadowRoot,
    canAdopt: boolean,
  ) => {
    const selected = generatedClientStyles(ctor, styles, canAdopt, root);
    if (selected) (state.styleScope ??= new CompiledStyleScope()).connect(root, selected);
  };
}

function buildDirectClass<R extends HTMLElement | ShadowRoot>(
  options: DirectDriverOptions,
  resolveRoot: ResolveRoot<R>,
  project: Project<R>,
  features?: typeof directStyles,
): GeneratedElementConstructor {
  assertGeneratedElementTag(options.tag);
  const connectStyles = features?.(options);

  class DirectElement extends OpenElementBase implements GeneratedElement {
    readonly #state = {
      root: null as DirectRoot<R> | null,
      styleScope: null as CompiledStyleScope | null,
      regionState: 'unobserved' as RegionState,
      connecting: false as Connecting,
      instance: null as LifetimeScope | null,
      bindings: null as Bindings | null,
      connection: null as LifetimeScope | null,
      projection: null as Projection<Record<string, unknown>> | null,
      ownedNodes: null as readonly Node[] | null,
    };

    connectedCallback(): void {
      const state = this.#state;
      if (state.projection !== null || state.connecting) return;
      if (typeof this.hasAttribute === 'function') isExpandedLightRootHost(this);
      themeHosts.connect(this);
      state.connecting = true;
      const hadInstance = state.instance !== null;
      let connection: LifetimeScope | null = null;
      try {
        const { root, kind, created } = resolveRoot(this, state);
        connectStyles?.(state, this.constructor, root, kind === 'light' || created);
        observeGeneratedRegion(state, root, !created);
        const instance = retainGeneratedInstance(
          state,
          (owner) => options.createInstance?.(owner) ?? {},
        );
        connection = instance.child();
        const projection = project(state, connection, root, {
          allowRecovery: !hadInstance,
          instance,
        });
        state.connection = connection;
        state.projection = projection;
        state.ownedNodes = projection.nodes;
        replayFirstGeneratedConnection(this, hadInstance);
      } catch (error) {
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
      } finally {
        finishGeneratedConnection(this, state, hadInstance, DirectElement.prototype);
      }
    }

    disconnectedCallback(): void {
      themeHosts.disconnect(this);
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
    value: Object.freeze([]),
  });
  Object.defineProperty(DirectElement, '__oeTag', { value: options.tag });
  return DirectElement;
}
