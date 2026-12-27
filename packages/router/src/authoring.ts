/**
 * Application authoring API for pages, islands, and request control flow.
 * Route modules and the generated server runtime can use this entry without
 * pulling Vite or build tooling into their runtime graphs.
 *
 * A route can default-export its compiled page element class directly.
 * `definePage(Component, descriptor?)` attaches an `openElementPage`
 * descriptor to either a compiled page element class or the route's exported
 * server function component. In the function form, the compiler-lowered
 * component becomes the descriptor's render function.
 */

export {
  OpenElementActionFailure,
  OpenElementNotFound,
  OpenElementRedirect,
  classifyActionResult,
  fail,
  isActionFailure,
  isOpenElementNotFound,
  isOpenElementRedirect,
  notFound,
  redirect,
  type ActionFailure,
  type ActionOutcome,
} from './authoring-signals.ts';
export {
  definePage,
  projectPageProps,
  type FunctionPageComponent,
  type JsonValue,
  type OpenElementFunctionPageDescriptor,
  type OpenElementPageDescriptor,
  type PageComponentConstructor,
  type PageErrorProjector,
  type PageHead,
  type PageHeadResolver,
  type PageMeta,
  type PagePropsContext,
  type PagePropsProjector,
  type PageRouteContext,
  type ServerPageComponent,
  type StructuredDataEntry,
} from './authoring-page.ts';
export {
  defineIslandConfig,
  type IslandConfig,
  type IslandDeliveryStrategy,
  type IslandPropertyConfig,
} from './authoring-island.ts';
