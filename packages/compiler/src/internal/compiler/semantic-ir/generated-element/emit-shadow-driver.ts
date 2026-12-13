/**
 * Direct element driver admission and the nested-host record spelling the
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

/**
 * Direct drivers skip the tracked properties and host channels. Only the
 * open-shadow adapter calls the projection bodies directly and requires a
 * claim. A client-only light host keeps its recipe, including the existing
 * remount rule for list templates that cannot claim their parser context.
 */
export function directElementFactory(
  module: FunctionModelModule,
  leaf: GeneratedLeafModule,
  options: GenerateElementModuleOptions,
  hasClientStyles: boolean,
):
  | 'createDirectLightElementClass'
  | 'createDirectShadowElementClassWithProjection'
  | 'createDirectShadowClient'
  | null {
  const light = options.root === undefined || options.root === 'light';
  if (
    options.allowDirectDriver !== true ||
    leaf.hostFeatures === null ||
    (light
      ? options.clientBundle !== true || options.clientOnly !== true
      : options.root !== 'shadow-open' || !leaf.hostFeatures.rootClaim) ||
    options.formAssociated === true ||
    (options.properties?.length ?? 0) !== 0 ||
    module.components.length !== 1 ||
    leaf.hostFeatures.context ||
    leaf.hostFeatures.ledger ||
    leaf.requiresPropsChanged ||
    leaf.requiredProps.length !== 0
  ) {
    return null;
  }
  function isDirectNode(node: FunctionModelNode): boolean {
    switch (node.kind) {
      case 'text':
      case 'dynamic-text':
        return true;
      case 'list':
        return light && node.template.every(isDirectNode);
      case 'fragment':
        return node.children.every(isDirectNode);
      case 'element':
        return (
          !node.tag.includes('-') &&
          node.tag !== 'slot' &&
          node.attributes.every(
            (attribute) =>
              attribute.kind === 'static' ||
              (attribute.channel !== 'ref' && attribute.channel !== 'html'),
          ) &&
          node.children.every(isDirectNode)
        );
      default:
        return false;
    }
  }

  const component = module.components[0]!;
  if (
    component.propsParam !== null ||
    component.recipes.length !== 0 ||
    component.contextProviders.length !== 0 ||
    component.resources.some(({ kind }) => kind !== 'signal' && kind !== 'local') ||
    component.lifecycle.some((hook) => hook.kind !== 'connect' || hook.receivesEnv) ||
    !component.roots.every(isDirectNode)
  ) {
    return null;
  }
  if (light) return 'createDirectLightElementClass';
  // Dev may attach live sheets after registration. Only production can omit this capability.
  if (options.clientBundle && !hasClientStyles) return 'createDirectShadowClient';
  return 'createDirectShadowElementClassWithProjection';
}
