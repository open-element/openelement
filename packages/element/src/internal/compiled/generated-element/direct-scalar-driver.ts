/** Scalar-property production direct driver layered over the leaf driver. */
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { isExpandedLightRootHost } from '../runtime/claim-invariants.ts';
import {
  createScalarPropertySupport,
  type DirectScalarLightOptions,
  type DirectScalarShadowOptions,
} from './direct-scalar.ts';
import {
  buildLeafDirectClass,
  createDirectLightClient,
  createDirectShadowClientLean,
  resolveOpenRootScalar,
} from './direct-leaf-driver.ts';
import type { GeneratedElementConstructor } from './shell.ts';
import type { DirectRoot } from './direct-common.ts';

export interface ScalarDriverOptions {
  readonly tag: string;
  readonly createInstance?: (owner: never, host?: never) => Readonly<Record<string, unknown>>;
}

function buildScalar(
  options: DirectScalarLightOptions | DirectScalarShadowOptions,
  resolveRoot: (
    host: HTMLElement,
    state: { root: DirectRoot<HTMLElement | ShadowRoot> | null },
  ) => DirectRoot<HTMLElement | ShadowRoot>,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  const ps = createScalarPropertySupport(properties) as unknown as {
    a: readonly string[];
    i(ctor: { prototype: HTMLElement }): void;
    f(el: HTMLElement, name: string, value: string | null): void;
    r(el: HTMLElement): void;
    c(el: HTMLElement): {
      p: Readonly<Record<string, unknown>>;
      v: import('@openelement/protocol/signal').WritableSignal<number>;
    };
    b(el: HTMLElement): void;
  };
  const Base = buildLeafDirectClass(rest, resolveRoot as never);
  class ScalarElement extends Base {
    static readonly observedAttributes = Object.freeze(ps.a);
    constructor() {
      super();
      ps.b(this);
      const c = ps.c(this);
      const self = this as unknown as {
        props: typeof c.p;
        propDeps: [typeof c.v];
        version: typeof c.v;
      };
      self.props = c.p;
      self.propDeps = [c.v];
      self.version = c.v;
    }
    reconcile(): void {
      ps.r(this);
    }
    attributeChangedCallback(
      name: string,
      _oldValue: string | null,
      newValue: string | null,
    ): void {
      ps.f(this, name, newValue);
    }
  }
  ps.i(ScalarElement);
  return ScalarElement;
}

/** Production light-root scalar island driver. */
export function createDirectScalarLightElementClass(
  options: DirectScalarLightOptions,
): GeneratedElementConstructor {
  return buildScalar(options, (host, state) => {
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
  });
}

/** Shadow/DSD scalar-property island driver. */
export function createDirectScalarShadowClient(
  options: DirectScalarShadowOptions,
): GeneratedElementConstructor {
  const delegatesFocus = options.delegatesFocus === true;
  const ctor = buildScalar(
    options,
    (host, state) => (state.root ??= resolveOpenRootScalar(host, delegatesFocus)),
  );
  if (delegatesFocus) {
    Object.defineProperty(ctor, 'delegatesFocus', { configurable: true, value: true });
  }
  return ctor;
}

export { createDirectLightClient, createDirectShadowClientLean };
