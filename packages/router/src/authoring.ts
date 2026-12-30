/**
 * Application authoring API for pages, islands, and request control flow.
 * Route modules and the generated server runtime can use this entry without
 * pulling Vite or build tooling into their runtime graphs.
 *
 * A route module default-exports its page function and declares optional
 * named exports (`head`, `render`, `loader`, `action`, `actions`,
 * `staticPaths`, `middleware`); the build lowers it into the internal page
 * descriptor. There is no public page-definition factory.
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
export type { JsonValue, PageHead, StructuredDataEntry } from './authoring-page.ts';
export type {
  IslandConfig,
  IslandDeliveryStrategy,
  IslandPropertyConfig,
} from './authoring-island.ts';
