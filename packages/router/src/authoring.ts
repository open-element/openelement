// Module split (ADR-0189): the authoring API is one kernel-free surface — page authoring, island delivery validation and the canonical control-flow predicates — split into four sibling modules (page surface, island surface, island shape admission, signals) that this entry re-exports so a route module importing @openelement/router still never pulls Vite or build tooling into the runtime graph; the boundary is unchanged: no Vite/build imports, and the generated server runtime reaches the canonical predicates through this same leaf.
/**
 * @openelement/router - application authoring API for the compiled architecture.
 *
 * This file is intentionally free of Vite/build imports. Route modules can
 * import from @openelement/router without pulling Vite tooling into the runtime
 * graph.
 *
 * Decision 0143: a route module's default export is the COMPILED page
 * element class itself — `@element('page-home') export default class
 * HomePage extends OpenElement { ... }` produced by the
 * `open:compiled-element` transform. `definePage(Class, descriptor?)`
 * attaches the page descriptor (head, route, renderIntent, the props
 * projector and the error projector) to that class as the `openElementPage`
 * static the pipeline reads; it never creates classes and never holds a
 * render function. There is no runtime JSX render path.
 *
 * The server function page form (alpha15) is the SAME call over the module's
 * exported TSX component function: the compiler has lowered it to a
 * generative HTML constructor, and definePage admits it as a
 * `kind: 'function-page'` descriptor whose render IS that function. This is
 * the only page form that carries a render function, and the function is
 * always compiler output — never authored HTML strings.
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
