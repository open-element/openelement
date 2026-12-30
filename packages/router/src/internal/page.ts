/**
 * Internal page-descriptor contract for compiled direct pages.
 *
 * NOT public author API: the direct-page transform lowers
 * `export default function Page(...)` route modules to a call to
 * {@linkcode attachPageDescriptor}, and generated route modules import it from
 * `@openelement/router/internal/page`. The descriptor carries the page's
 * compiled render function plus the build-time metadata the generated entry
 * reads (`head`, `renderIntent`, default `props` projection).
 *
 * The public authoring surface exposes no `definePage`-style factory: an author
 * writes a direct page module (a default-exported function plus optional named
 * exports) and the transform attaches this descriptor.
 */

import { ERROR_PREFIX } from '@openelement/protocol/errors';
import type { JsonValue, PageHead, StructuredDataEntry } from '../authoring-page.ts';
import { authoringError, PageErrorCode } from './error-codes.ts';

export type { JsonValue, PageHead, StructuredDataEntry };

type PageRenderingMode = 'static' | 'dynamic';
export type PageMeta = Record<string, unknown>;

export interface PageRouteContext {
  path?: string;
  filePath?: string;
}

/**
 * The request-scoped context handed to a page's head resolver and default
 * props projection. Everything a compiled page can render passes through here:
 * the compiled render() only reads declared properties, so this context is the
 * single deterministic seam that maps loader data, action data, params and
 * request onto the page's compiled properties.
 */
export interface PagePropsContext<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  data: Data | undefined;
  /**
   * The 422 re-render payload of a RETURNED action failure (`fail(status,
   * data)`): the classified `failure.data`, verbatim. It is `undefined` on
   * every other render — a successful action answers 303 (PRG), and the
   * projector runs again only on the redirected GET, where success data
   * arrives through the loader's re-run (read the PRG target's query state
   * there). There is no success envelope on this channel by design: a
   * successful non-GET action answers 303 (the PRG contract).
   */
  actionData: unknown;
  params: Params;
  request?: Request;
  /** Resolved application locale for this render, when i18n is configured. */
  locale?: string;
  route: PageRouteContext;
  meta: PageMeta;
}

/**
 * Maps the request-scoped context onto the page's compiled properties. The
 * direct-page transform supplies the default projector that exposes
 * `data`/`actionData`/`params`/`locale` as the page function's props.
 */
export type PagePropsProjector<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = (context: PagePropsContext<Data, Params>) => Record<string, unknown>;

/**
 * Resolves a page's head from the request-scoped context (#1326).
 * The resolver receives the same context object the props projector gets and
 * must stay a pure function of it — the Document seam (@openelement/router/
 * document) never fetches, caches, or schedules loaders on its own.
 */
export type PageHeadResolver<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = (context: PagePropsContext<Data, Params>) => PageHead;

/**
 * A compiled server page component function (alpha15 server lane): the route
 * module's exported TSX component after the server component lane compiled it
 * — props in, final HTML out. While authoring, the TSX function's inferred
 * type is JSX.Element-returning (the compiler owns the body), so this type
 * admits every function shape.
 */
export type ServerPageComponent = (...args: never[]) => unknown;

/** The internal descriptor input the direct-page transform emits. */
export interface FunctionPageDescriptorInput<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  head?: PageHead | PageHeadResolver<Data, Params>;
  renderIntent?: { mode?: PageRenderingMode };
  props?: PagePropsProjector<Data, Params>;
}

/**
 * The function-page descriptor the pipeline reads
 * (`module.default.openElementPage` with `kind: 'function-page'`): head,
 * render intent, optional props projection, and the compiled component
 * function — no element class exists, so the generated entry registers nothing
 * and renders through the render function.
 */
export interface OpenElementFunctionPageDescriptor<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  kind: 'function-page';
  head?: PageHead | PageHeadResolver<Data, Params>;
  renderIntent: { mode: PageRenderingMode };
  props?: PagePropsProjector<Data, Params>;
  render: ServerPageComponent;
}

/** The route-module default export shape a direct page compiles to. */
export type FunctionPageComponent<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = ServerPageComponent & {
  openElementPage: OpenElementFunctionPageDescriptor<Data, Params>;
};

const PAGE_DESCRIPTOR_FIELDS = new Set(['head', 'renderIntent', 'props']);

/**
 * Attach the internal page descriptor to a compiled server page function.
 *
 * Only the compiled direct-page form is admitted: the first argument is the
 * route module's exported server function component, and the descriptor is
 * produced by the compiler transform (or, in explicit HTTP mode, by the
 * host's own page wiring). The public authoring surface exposes no such
 * factory — authors write a direct page module.
 */
export function attachPageDescriptor<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
>(
  component: ServerPageComponent,
  descriptor?: FunctionPageDescriptorInput<Data, Params>,
): FunctionPageComponent<Data, Params> {
  if (typeof component !== 'function') {
    throw authoringError(
      PageErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} the internal page descriptor requires a server page function as its first argument. ` +
        'A direct page module default-exports the page function itself; the transform attaches the descriptor.',
    );
  }
  if (descriptor !== undefined) {
    if (typeof descriptor !== 'object' || descriptor === null || Array.isArray(descriptor)) {
      throw authoringError(
        PageErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} the internal page descriptor must be an object. ` +
          'Write only the direct-page descriptor fields { head?, renderIntent?, props? }.',
      );
    }
    for (const key of Object.keys(descriptor)) {
      if (PAGE_DESCRIPTOR_FIELDS.has(key)) continue;
      throw authoringError(
        PageErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} the internal page descriptor does not accept top-level "${key}". ` +
          'Direct pages declare head/render/loader/action/actions/staticPaths/middleware as module exports.',
      );
    }
    if (descriptor.props !== undefined && typeof descriptor.props !== 'function') {
      throw authoringError(
        PageErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} the internal page descriptor props seam must be a projector function. ` +
          'Use the direct-page transform default projection instead of a literal.',
      );
    }
  }
  // decision 0121 (#572): validate the mode at definition time — a typo like
  // 'dynmaic' must not silently prerender a request-time page.
  const renderMode = descriptor?.renderIntent?.mode ?? 'static';
  if (renderMode !== 'static' && renderMode !== 'dynamic') {
    throw authoringError(
      PageErrorCode.RENDER_MODE,
      `${ERROR_PREFIX} renderIntent.mode must be 'static' or 'dynamic' ` +
        `(got "${String(descriptor?.renderIntent?.mode)}"). ` +
        "Use 'static' for a build-time prerendered page (the default) or 'dynamic' for a " +
        'per-request page that runs its loader on every request.',
    );
  }
  const render = component as ServerPageComponent;
  const pageDescriptor: OpenElementFunctionPageDescriptor<Data, Params> = {
    kind: 'function-page',
    ...(descriptor?.head !== undefined ? { head: descriptor.head } : {}),
    renderIntent: { mode: renderMode },
    ...(descriptor?.props !== undefined ? { props: descriptor.props } : {}),
    render,
  };
  Object.defineProperty(render, 'openElementPage', {
    value: pageDescriptor,
    writable: true,
    configurable: true,
  });
  return render as FunctionPageComponent<Data, Params>;
}
