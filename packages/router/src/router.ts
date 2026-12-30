/**
 * Pure Route Mode matching core shared by `./http` and `./client`: no Element,
 * host or build dependencies. It is internal now that the public entry points
 * are the exported `./http` and `./client` subpaths.
 */
export { URLPatternRouter } from './internal/router/url-pattern-router.ts';
export type {
  RouteMatch,
  RouteOptions,
  RoutePattern,
  RoutePatternComponentResult,
  RoutePatternComponents,
  RoutePatternResult,
  RouteRecord,
  RouteResolution,
  URLPatternConstructor,
} from './internal/router/url-pattern-router.ts';
export { normalizeRoutePatternForURLPattern } from './internal/router/route-pattern.ts';
