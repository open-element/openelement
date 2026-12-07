/**
 * The direct-shadow driver admission and the nested-host record spelling the
 * shadow host producer forwards.
 *
 * Split out of `emit.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import { NESTED_HOST_EXPANDER } from '@openelement/protocol/style-sheet';
import type {
  FunctionModelModule,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { GeneratedLeafModule } from '../generated-leaf/generate.ts';
import type { GenerateElementModuleOptions } from './emit-contract.ts';

/**
 * The host record a shadow host producer hands its leaf's `__ssr`.
 *
 * The leaf already routes every custom-element tag through the ONE `nestedHost`
 * helper, which reads the expander off this record (`nestedHost.ts`'s
 * `NESTED_HOST_PROPERTY`). The LIGHT root's producer has always supplied it; the
 * SHADOW wrapper did not, which is why a shadow page's inner components rendered
 * as bare tags. This is the record's spelling, kept in one place so the emitted
 * bytes and the runtime helper can never drift about the field name.
 */
export const NESTED_HOST_RECORD_ARG: string = `nestedHost === undefined ? undefined : { "${NESTED_HOST_EXPANDER}": nestedHost }`;

function isDirectShadowNode(node: FunctionModelNode): boolean {
  switch (node.kind) {
    case 'text':
    case 'dynamic-text':
      return true;
    case 'fragment':
      return node.children.every(isDirectShadowNode);
    case 'element':
      return (
        !node.tag.includes('-') &&
        node.tag !== 'slot' &&
        node.attributes.every(
          (attribute) =>
            attribute.kind === 'static' ||
            (attribute.channel !== 'ref' && attribute.channel !== 'html'),
        ) &&
        node.children.every(isDirectShadowNode)
      );
    default:
      return false;
  }
}

export function admitsDirectShadowDriver(
  module: FunctionModelModule,
  leaf: GeneratedLeafModule,
  options: GenerateElementModuleOptions,
): boolean {
  if (
    options.allowDirectShadowDriver !== true ||
    options.root !== 'shadow-open' ||
    options.formAssociated === true ||
    (options.properties?.length ?? 0) !== 0 ||
    module.components.length !== 1 ||
    leaf.hostFeatures?.rootClaim !== true ||
    leaf.hostFeatures.context ||
    leaf.hostFeatures.ledger ||
    leaf.requiresPropsChanged ||
    leaf.requiredProps.length !== 0
  ) {
    return false;
  }
  const component = module.components[0]!;
  return (
    component.propsParam === null &&
    component.recipes.length === 0 &&
    component.contextProviders.length === 0 &&
    component.resources.every(({ kind }) => kind === 'signal' || kind === 'local') &&
    component.lifecycle.every((hook) => hook.kind === 'connect' && !hook.receivesEnv) &&
    component.roots.every(isDirectShadowNode)
  );
}
