/**
 * Internal entry for the generated Custom Element class and host SSR helpers.
 *
 * Descriptor normalization and defaults are DOM-free and shared by the class
 * and SSR props resolution. The shell owns the element's retained instance,
 * its per-connect scope, and its mount or claim projection. Disconnect
 * disposes the connection while retaining the region and instance. Explicit
 * teardown releases the instance and detaches only the region it owns when
 * requested. The constructor never reads attributes or children.
 *
 * The shell's implementation lives in sibling modules under the same
 * `shell-` prefix, one per concern:
 *
 * - `shell-state.ts` — the per-element state record and its accessors;
 * - `shell-prop-seed.ts` — the SSR host-property seed and the JSON seed wire;
 * - `shell-light-ssr.ts` — the light-root SSR producer wrapper;
 * - `shell-properties.ts` — the declared-property write/reconcile runtime;
 * - `shell-channels.ts` — the host-record channels and connection roots;
 * - `shell-class.ts` — the class factory (connect/claim/disconnect/teardown).
 *
 * Generated code reaches the recipe runtime and the canonical property
 * conversions through this entry without pulling in the Part Program executor.
 * This module keeps the entry's exported surface identical: the same names,
 * re-exported from the module that now owns each one.
 */
import { GeneratedElementForm } from './form.ts';
import { createGeneratedElementContext } from './context.ts';
import { generatedElementLedger } from './shell-state.ts';
import { generatedElementProperties } from './shell-properties.ts';
import { generatedElementScalarProperties } from './shell-scalar-properties.ts';
import { generatedElementStyles } from './shell-styles.ts';
import { generatedElementInternals } from './shell-internals.ts';
import { generatedElementClaimRecovery } from './claim-recovery.ts';
import { generatedElementClientClaimRecovery } from './client-recovery.ts';
import { createGeneratedElementClassWithFeatures } from './shell-class.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';
import type { GeneratedElementDescriptor } from './descriptor.ts';

export {
  createGeneratedElementContext,
  GeneratedElementForm,
  generatedElementInternals,
  generatedElementClaimRecovery,
  generatedElementClientClaimRecovery,
  generatedElementScalarProperties,
  generatedElementStyles,
};
export { createDirectLightElementClass, createDirectShadowClient } from './direct-styles.ts';
export {
  createDirectShadowElementClass,
  createDirectShadowElementClassWithProjection,
} from './direct-sync.ts';
export { createDirectShadowClientLean } from './direct-shadow.ts';
export { createDirectScalarLightElementClass } from './direct-scalar-light.ts';
export { createDirectScalarShadowClient } from './direct-scalar-shadow.ts';
export { generatedElementLedger };

export { resolveGeneratedElementProps } from './descriptor.ts';
export type {
  GeneratedElementDescriptor,
  GeneratedElementHost,
  GeneratedElementProperty,
  GeneratedElementPropertyType,
} from './descriptor.ts';

/**
 * The emitted class and its host-level SSR wrapper share this entry. Light
 * components tree-shake the DSD serializer because they emit no host wrapper.
 */
export { serializeGeneratedElementHtml } from './dsd-ssr.ts';
export type { GeneratedElementSsrInput, GeneratedElementSsrRoot } from './dsd-ssr.ts';

export {
  seedGeneratedElementHostProperties,
  seedGeneratedElementHostPropertiesWithoutRows,
} from './shell-prop-seed.ts';
export type { GeneratedElement, GeneratedElementConstructor } from './shell-state.ts';
export { generatedElementProperties };
export {
  createGeneratedElementClassWithFeatures,
  createGeneratedLightElementClassWithFeatures,
} from './shell-class.ts';

/**
 * Build the element class for one descriptor without registering it. Exposed so
 * the M09-1 emitter can decide its registration point; consumers normally use
 * {@linkcode defineGeneratedElement}.
 */
export function createGeneratedElementClass<P extends object = Record<string, unknown>>(
  descriptor: GeneratedElementDescriptor<P>,
): GeneratedElementConstructor {
  return createGeneratedElementClassWithFeatures(descriptor, {
    form: GeneratedElementForm,
    context: createGeneratedElementContext,
    ledger: generatedElementLedger,
    properties: generatedElementProperties,
    styles: generatedElementStyles,
    internals: generatedElementInternals,
    recovery: generatedElementClaimRecovery,
  });
}

/**
 * Explicit registration: build the generated class and define it in the current
 * realm's `customElements` registry. Registration is the caller's deliberate
 * act; constructing the class alone does not register anything.
 *
 * This is a test/emitter hook, not the M09 registration contract: M09-1 still
 * owns the generated class ABI, the registration point, and the compiler/plugin
 * integration. Nothing here is exported from a package barrel.
 */
export function defineGeneratedElement<P extends object = Record<string, unknown>>(
  descriptor: GeneratedElementDescriptor<P>,
): GeneratedElementConstructor {
  const ctor = createGeneratedElementClass(descriptor);
  customElements.define(descriptor.tag, ctor as unknown as CustomElementConstructor);
  return ctor;
}
