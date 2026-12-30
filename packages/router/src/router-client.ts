/** Browser navigation and matching entry for Router Route Mode; independent of Element. */
export { compileRouteMatcher, createRouter, matchRoute } from './internal/router/client-router.ts';
export type {
  CompiledRouteMatcher,
  RouteConfig,
  RouterInstance,
  RouterMode,
} from './internal/router/client-router.ts';
export { URLPatternRouter } from './internal/router/url-pattern-router.ts';
export type {
  RouteMatch,
  RouteOptions,
  RouteRecord,
  RouteResolution,
} from './internal/router/url-pattern-router.ts';
