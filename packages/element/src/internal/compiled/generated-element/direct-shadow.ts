/** Shadow/DSD direct projection driver (excluded from the shared runtime chunk). */
import { buildDirectClass } from './direct-driver.ts';
import type {
  DirectDriverOptions,
  DirectShadowProjectionOptions,
  Project,
} from './direct-common.ts';
import { resolveOpenRootDirect } from './direct-shadow-root.ts';
import { rawProjection } from './direct-projection.ts';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export function buildOpenClass(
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
  const ctor = buildOpenClass(options, rawProjection(options) as Project<ShadowRoot>);
  return ctor;
}

export function createDirectShadowProjectionClient(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  const resolved =
    options.loadClaimRecovery === undefined && options.recoverClaim === undefined
      ? { ...options, loadClaimRecovery: loadGeneratedClaimRecovery }
      : options;
  return buildOpenClass(resolved, rawProjection(resolved) as Project<ShadowRoot>);
}
