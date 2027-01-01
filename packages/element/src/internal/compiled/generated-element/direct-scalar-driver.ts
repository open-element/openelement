/** Scalar-property production direct driver layered over the leaf driver. */
import {
  createScalarPropertySupport,
  type DirectScalarLightOptions,
  type DirectScalarShadowOptions,
} from './direct-scalar.ts';
import {
  buildLeafDirectClass,
  createDirectLightClient,
  createDirectShadowClientLean,
  lightRoot,
  resolveOpenRootScalar,
} from './direct-leaf-driver.ts';
import type { GeneratedElementConstructor } from './shell.ts';
import type { ResolveRoot } from './direct-common.ts';

function buildScalar(
  options: DirectScalarLightOptions | DirectScalarShadowOptions,
  resolveRoot: ResolveRoot<HTMLElement | ShadowRoot>,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  const ps = createScalarPropertySupport(properties);
  const Base = buildLeafDirectClass(rest, resolveRoot);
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
  return buildScalar(options, lightRoot);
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
