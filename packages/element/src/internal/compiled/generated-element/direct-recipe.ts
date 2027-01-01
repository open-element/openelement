/** Recipe-backed direct projection helper (excluded from the shared runtime chunk). */
import { prepareGeneratedRegion } from './driver-ownership.ts';
import {
  emptyProps,
  recoveryOptions,
  type DirectRecipeOptions,
  type Project,
} from './direct-common.ts';

export function recipeProjection(options: DirectRecipeOptions): Project<HTMLElement | ShadowRoot> {
  return (state, owner, root, projection) => {
    const host = {
      retained: state.ownedNodes,
      bindings: state.bindings!,
      props: emptyProps,
      __oe_hostElement: projection.element,
      __oe_states: undefined,
    };
    const recipe = options.createRecipe(owner, host);
    return prepareGeneratedRegion(state, owner, recipe, root, {
      allowRecovery: projection.allowRecovery,
      instance: projection.instance,
      ...recoveryOptions(options),
    });
  };
}
