/** Shadow-root recipe-based direct driver (excluded from the shared runtime chunk). */
import type { DirectRecipeOptions } from './direct-common.ts';
import { buildOpenClass } from './direct-shadow.ts';
import { recipeProjection } from './direct-recipe.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export function createDirectShadowElementClassBase(
  options: DirectRecipeOptions,
): GeneratedElementConstructor {
  return buildOpenClass(options, recipeProjection(options));
}
