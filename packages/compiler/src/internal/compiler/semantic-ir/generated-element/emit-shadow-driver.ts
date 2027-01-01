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
  declaresStyles = false,
):
  | 'createDirectLightElementClass'
  | 'createDirectShadowElementClassWithProjection'
  | 'createDirectShadowClient'
  | 'createDirectShadowClientLean'
  | 'createDirectScalarShadowClient'
  | 'createDirectScalarLightElementClass'
  | 'createDirectLightClient'
  | null {
  const light = options.root === undefined || options.root === 'light';
  const shadow = options.root === 'shadow-open';
  if (
    options.allowDirectDriver !== true ||
    leaf.hostFeatures === null ||
    options.formAssociated === true ||
    module.components.length !== 1 ||
    leaf.hostFeatures.context ||
    leaf.hostFeatures.ledger
  ) {
    return null;
  }
  const properties = options.properties ?? [];
  const production = options.clientBundle === true;
  const scalarProperties =
    properties.length > 0 &&
    properties.every(
      (property) =>
        (property.type === 'string' || property.type === 'number' || property.type === 'boolean') &&
        property.attribute !== null &&
        property.reflect !== true &&
        property.parameterDefault !== true,
    );
  const allowShadowSlot = shadow && production;
  // B4-17: JSX `ref` attributes and setup `ref()` handles share the generated
  // leaf's ref channel (install/cleanup on the projection scope), so they stay
  // on the direct lane; only the `html` channel remains outside it. Top-level
  // `effect()` is a zero-argument connect hook and is admitted below.
  function isDirectNode(node: FunctionModelNode): boolean {
    switch (node.kind) {
      case 'text':
      case 'dynamic-text':
        return true;
      case 'condition':
        return (
          node.consequent.every(isDirectNode) &&
          (node.alternate === null || node.alternate.every(isDirectNode))
        );
      case 'list':
        return node.template.every(isDirectNode);
      case 'fragment':
        return node.children.every(isDirectNode);
      case 'element':
        return (
          !node.tag.includes('-') &&
          (allowShadowSlot || node.tag !== 'slot') &&
          node.attributes.every(
            (attribute) => attribute.kind === 'static' || attribute.channel !== 'html',
          ) &&
          node.children.every(isDirectNode)
        );
      default:
        return false;
    }
  }

  const component = module.components[0]!;
  if (
    component.recipes.length !== 0 ||
    component.contextProviders.length !== 0 ||
    component.resources.some(
      ({ kind }) => kind !== 'signal' && kind !== 'computed' && kind !== 'local' && kind !== 'ref',
    ) ||
    component.lifecycle.some(
      (hook) => hook.kind !== 'connect' || (hook.receivesEnv && (!production || hook.usesStates)),
    ) ||
    !component.roots.every(isDirectNode)
  ) {
    return null;
  }
  if (
    production &&
    options.scoped !== true &&
    scalarProperties &&
    component.propsParam !== null &&
    component.propsPattern === undefined &&
    !hasClientStyles
  ) {
    if (shadow) return leaf.hostFeatures.rootClaim ? 'createDirectScalarShadowClient' : null;
    if (light && options.clientOnly !== true) {
      return leaf.hostFeatures.rootClaim ? 'createDirectScalarLightElementClass' : null;
    }
    return null;
  }
  if (
    properties.length !== 0 ||
    component.propsParam !== null ||
    component.propsPattern !== undefined ||
    leaf.requiresPropsChanged ||
    leaf.requiredProps.length !== 0
  ) {
    return null;
  }
  if (light) {
    if (!production) return null;
    if (options.clientOnly === true) return 'createDirectLightElementClass';
    return leaf.hostFeatures.rootClaim ? 'createDirectLightClient' : null;
  }
  if (!shadow || !leaf.hostFeatures.rootClaim) return null;
  // Dev may attach live sheets after registration. Only production can omit this capability.
  if (production && !hasClientStyles) {
    // Scoped shadow roots keep the full open-root registry path. Unstyled
    // islands need no document-theme mirroring (the same rule the production
    // full shell already applies when no style feature is injected), so they
    // use the lean unthemed factory. Styled islands keep the themed factory.
    if (options.scoped === true) return 'createDirectShadowClient';
    if (component.lifecycle.some((hook) => hook.receivesEnv)) {
      return 'createDirectShadowClientLean';
    }
    return declaresStyles ? 'createDirectShadowClient' : 'createDirectShadowClientLean';
  }
  return 'createDirectShadowElementClassWithProjection';
}
