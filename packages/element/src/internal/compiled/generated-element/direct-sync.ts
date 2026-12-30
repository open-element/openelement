/**
 * Dev/unbundled direct factories: they inject the synchronous recovery
 * implementation so claim repair runs inside the connecting callback. The
 * production client factories live in `direct-styles.ts` / `direct-scalar.ts`
 * and load recovery lazily instead.
 */
import { recoverGeneratedClaim } from './claim-recovery.ts';
import type { DirectRecipeOptions, DirectShadowProjectionOptions } from './direct-common.ts';
import { createDirectShadowElementClassWithProjectionBase } from './direct-shadow.ts';
import { createDirectShadowElementClassBase } from './direct-shadow-recipe.ts';
import { createStyleSupport, themeSupport, type DirectStyledOptions } from './direct-styles.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export function createDirectShadowElementClass(
  options: DirectRecipeOptions & DirectStyledOptions,
): GeneratedElementConstructor {
  const { styles, ...rest } = options;
  return createDirectShadowElementClassBase({
    ...rest,
    recoverClaim: recoverGeneratedClaim,
    styleSupport: createStyleSupport(styles),
    themeSupport,
  });
}

export function createDirectShadowElementClassWithProjection(
  options: DirectShadowProjectionOptions & DirectStyledOptions,
): GeneratedElementConstructor {
  const { styles, ...rest } = options;
  return createDirectShadowElementClassWithProjectionBase({
    ...rest,
    recoverClaim: recoverGeneratedClaim,
    styleSupport: createStyleSupport(styles),
    themeSupport,
  });
}
