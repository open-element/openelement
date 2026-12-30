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
    const channels = options.propertySupport?.channels(projection.element);
    const host = {
      retained: state.ownedNodes,
      bindings: state.bindings!,
      props: channels?.props ?? emptyProps,
      ...(channels === undefined
        ? {}
        : { propsChanged: channels.version, propDepsFor: channels.propDepsFor }),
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
