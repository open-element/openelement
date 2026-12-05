/**
 * Thin public compatibility layer over the pure routing core.
 *
 * The matching engine — route identity, pattern construction, the
 * `URLPatternList` index, input-URL parsing, base-path/trailing-slash
 * normalization, param decoding and HTTP method policy — is owned by
 * {@link URLPatternRouter} in `url-pattern-router.ts`. Nothing in this module
 * decides matching behaviour; it exists only so that the long-standing import
 * path, the `RouteTable` spelling and the structural types keep resolving for
 * every consumer that already depends on them.
 */
import {
  type RouteRecord,
  type RouteTableOptions,
  type URLPatternConstructor,
  URLPatternRouter,
} from './url-pattern-router.ts';

export type {
  RouteMatch,
  RoutePattern,
  RoutePatternComponentResult,
  RoutePatternComponents,
  RoutePatternResult,
  RouteRecord,
  RouteResolution,
  RouteTableOptions,
  URLPatternConstructor,
} from './url-pattern-router.ts';
export { parseInputUrl, resolveRouteMethod } from './url-pattern-router.ts';

/**
 * Immutable route matcher built once from a route list — the retained public
 * spelling of {@link URLPatternRouter}. It adds no behaviour of its own: the
 * constructor signature, the frozen `routes`/`options` fields and the
 * `match` / `resolve` / `candidateCount` operations are inherited verbatim, so
 * both classes answer identically by construction.
 */
export class RouteTable<T extends RouteRecord> extends URLPatternRouter<T> {
  constructor(routes: readonly T[], Pattern?: URLPatternConstructor, options?: RouteTableOptions) {
    super(routes, Pattern, options);
  }
}
