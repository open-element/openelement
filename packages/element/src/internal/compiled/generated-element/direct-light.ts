/** Light-root production direct projection driver (no shadow/DSD or recipe code). */
import { assertGeneratedLightFocus } from './descriptor-core.ts';
import { buildDirectClass } from './direct-driver.ts';
import { lightRoot, type DirectShadowProjectionOptions } from './direct-common.ts';
import { rawProjection } from './direct-projection.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export { lightRoot };

/** Light-root production direct leaf driver (raw mount/claim projection). */
export function createDirectLightClientBase(
  options: DirectShadowProjectionOptions,
): GeneratedElementConstructor {
  assertGeneratedLightFocus(options.delegatesFocus);
  return buildDirectClass(options, lightRoot, rawProjection(options));
}
