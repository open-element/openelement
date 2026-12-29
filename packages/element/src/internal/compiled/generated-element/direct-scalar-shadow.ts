/** Shadow/DSD scalar-property island driver (excluded from the shared runtime chunk). */
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import { resolveOpenRootScalar } from './direct-scalar-shadow-root.ts';
import { buildScalarDirectClass } from './direct-scalar-driver.ts';
import { createScalarPropertySupport, type DirectScalarShadowOptions } from './direct-scalar.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export function createDirectScalarShadowClient(
  options: DirectScalarShadowOptions,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  const resolved = {
    ...rest,
    ...(rest.loadClaimRecovery === undefined && rest.recoverClaim === undefined
      ? { loadClaimRecovery: loadGeneratedClaimRecovery }
      : {}),
    propertySupport: createScalarPropertySupport(properties),
  };
  const delegatesFocus = resolved.delegatesFocus === true;
  const ctor = buildScalarDirectClass(resolved, (host, state) => {
    const root = (state.root ??= resolveOpenRootScalar(host, delegatesFocus));
    return root;
  });
  if (delegatesFocus) {
    Object.defineProperty(ctor, 'delegatesFocus', { configurable: true, value: true });
  }
  return ctor;
}
