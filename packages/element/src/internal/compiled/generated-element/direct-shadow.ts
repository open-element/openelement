/** Activation driver for compiler-proven leaves with no host channels. */
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { OpenElementBase } from '../../../open-element-base.ts';
import { CompiledStyleScope, themeManager } from '../../../open-element-styles.ts';
import { runAllKeepingFirstError } from '../first-error.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import { projectOwnGeneratedLeaf, type Projection, type Recipe } from '../runtime/recipe.ts';
import { removeNodes } from '../runtime/values.ts';
import {
  assertGeneratedElementTag,
  assertGeneratedLightFocus,
  normalizeGeneratedStyles,
} from './descriptor.ts';
import {
  generatedClientStyles,
  finishGeneratedConnection,
  forgetMountOnlyRegion,
  observeGeneratedRegion,
  projectGeneratedRegion,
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
type Project<R> = (
  state: { readonly bindings: Bindings | null; regionState: RegionState },
  owner: LifetimeScope,
  root: R,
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
  return buildDirectClass(options, lightRoot, recipeProjection(options));
}

export function createDirectShadowElementClass(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  return buildOpenClass(options, recipeProjection(options));
}

function recipeProjection(options: DirectRecipeOptions): Project<HTMLElement | ShadowRoot> {
  return (state, owner, root) => {
    const recipe = options.createRecipe(owner, { bindings: state.bindings!, props: emptyProps });
    return projectGeneratedRegion(state, owner, recipe, root);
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
      const resolved = (state.root ??= resolveGeneratedOpenRoot(host, delegatesFocus));
      assertGeneratedRootOptions(resolved.root, 'open', delegatesFocus);
      return resolved;
    },
    project,
  );
  if (delegatesFocus)
    Object.defineProperty(ctor, 'delegatesFocus', { configurable: true, value: true });
  return ctor;
}

/** The compiler supplies the same mount and claim bodies without a Recipe envelope. */
export function createDirectShadowElementClassWithProjection(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  const { source, mount, claim } = options;
  return buildOpenClass(options, (state, owner, root) => {
    const host: DirectLeafHost = { bindings: state.bindings!, propDeps: [] };
    if (state.regionState === 'present') {
      return projectOwnGeneratedLeaf(
        owner,
        source,
        (scope) => claim(scope, emptyProps, host, root),
        root,
        false,
      );
    }
    const projection = projectOwnGeneratedLeaf(
      owner,
      source,
      (scope) => mount(scope, emptyProps, host),
      root,
      true,
    );
    state.regionState = 'present';
    return projection;
  });
}

function buildDirectClass<R extends HTMLElement | ShadowRoot>(
  options: DirectDriverOptions,
  resolveRoot: ResolveRoot<R>,
  project: Project<R>,
): GeneratedElementConstructor {
  assertGeneratedElementTag(options.tag);
  const styles = normalizeGeneratedStyles(options.styles);

  class DirectElement extends OpenElementBase implements GeneratedElement {
    readonly #state = {
      root: null as DirectRoot<R> | null,
      styleScope: null as CompiledStyleScope | null,
      regionState: 'unobserved' as RegionState,
      connecting: false,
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
      themeManager.connect(this);
      state.connecting = true;
      const hadInstance = state.instance !== null;
      let connection: LifetimeScope | null = null;
      try {
        const { root, kind, created } = resolveRoot(this, state);
        const selectedStyles = generatedClientStyles(
          this.constructor,
          styles,
          kind === 'light' || created,
        );
        if (selectedStyles !== undefined) {
          (state.styleScope ??= new CompiledStyleScope()).connect(root, [...selectedStyles]);
        }
        observeGeneratedRegion(state, root, !created);
        const instance = retainGeneratedInstance(
          state,
          (owner) => options.createInstance?.(owner) ?? {},
        );
        connection = instance.child();
        const projection = project(state, connection, root);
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
        finishGeneratedConnection(this, state);
      }
    }

    disconnectedCallback(): void {
      themeManager.disconnect(this);
      const state = this.#state;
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
