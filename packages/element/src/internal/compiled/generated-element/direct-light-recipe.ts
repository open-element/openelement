/** Light-root recipe-based direct driver (legacy/client-only lane). */
import { assertGeneratedLightFocus } from './descriptor-core.ts';
import { buildDirectClass } from './direct-driver.ts';
import type { DirectRecipeOptions } from './direct-common.ts';
import { lightRoot } from './direct-light.ts';
import { recipeProjection } from './direct-recipe.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export function createDirectLightElementClassBase(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  assertGeneratedLightFocus(options.delegatesFocus);
  return buildDirectClass(options, lightRoot, recipeProjection(options));
}
