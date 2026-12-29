/**
 * @openelement/router/internal/server-runtime — page descriptor and props projection.
 *
 * The request-time page semantics of the generated Hono entry: the canonical
 * page-definition/route-meta extractors, the page props projection seams
 * (#1214: every projection filters the canonical dangerous-key set), and the
 * path-derived locale resolution. The logic lives in this real module rather
 * than inside a codegen template string, so it is directly unit-testable.
 *
 * The dangerous-key set is injected, not imported: the narrow runtime reads
 * mirror the generated helpers exactly, and the caller binds the policy —
 * since #1470 block e that caller is the generated-app factory (app.ts),
 * which imports the canonical DANGEROUS_KEYS constant re-exported by the
 * kernel-free /authoring leaf and hands it to
 * {@linkcode createPagePropsRuntime}; the generated
 * entry carries no serialized copy of it.
 *
 * Route modules are author-shaped and reach this module as opaque records —
 * the narrow runtime reads mirror the generated helpers exactly.
 */

import { PAGE_ROOT_ATTRIBUTE } from '@openelement/protocol/part-program';
import { PageErrorCode, serveError } from './error-codes.ts';

/** The internal page descriptor a direct page route module carries on its default export. */
export type PageDefinition = Record<string, unknown>;

/** A route module namespace as the generated entry imports it (`import * as $route`). */
export interface RouteModule {
  default?: {
    openElementPage?: PageDefinition;
    [key: string]: unknown;
  };
  loader?: unknown;
  [key: string]: unknown;
}

/**
 * Canonical page-definition extractor: a route module's default export
 * carries the authoring descriptor on `openElementPage`; anything else
 * projects to the empty descriptor. Kept a hoisted-friendly plain function —
 * the generated entry calls it at module evaluation (route registration,
 * routeInfo) and inside every request handler.
 */
export function pageDefinition(routeModule: unknown): PageDefinition {
  const module = routeModule as RouteModule | undefined | null;
  return module?.default?.openElementPage || {};
}

/**
 * Canonical route metadata derived from a route module: only the keys the
 * entry consumers read (route, layout, title, description), each present
 * exactly when the descriptor defines it — spread-conditional, so an absent
 * key stays absent instead of becoming `undefined`.
 */
export function routeMeta(routeModule: unknown): Record<string, unknown> {
  const page = pageDefinition(routeModule) as {
    route?: { layout?: unknown };
    head?: { title?: unknown; description?: unknown };
  };
  return {
    ...(page.route !== undefined ? { route: page.route } : {}),
    ...(page.route?.layout !== undefined ? { layout: page.route.layout } : {}),
    ...(page.head?.title !== undefined ? { title: page.head.title } : {}),
    ...(page.head?.description !== undefined ? { description: page.head.description } : {}),
  };
}

/**
 * Path-derived locale resolution: the first non-empty path segment when it is
 * a declared locale, the fallback otherwise. `locales` is the generated
 * entry's `__locales` project declaration, so request-time resolution and the
 * pages the build emits agree (see expandI18nLocales).
 */
export function localeFromPath(
  locales: readonly string[],
  path: unknown,
  fallback: string,
): string {
  const first = String(path || '/')
    .split('/')
    .filter(Boolean)[0];
  return locales.includes(first) ? first : fallback;
}

/** The request-scoped page context the generated handlers build for one render (#1326). */
export interface PageContext {
  params?: unknown;
  data?: unknown;
  [key: string]: unknown;
}

/** The projected props record handed to the compiled page host. */
export type ProjectedProps = Record<string, unknown>;

/**
 * The page props projection runtime: the default projection from route
 * params/loader data plus the descriptor's `props` projector seam. Every seam
 * filters the canonical dangerous-key set (#1214) so hostile params, loader
 * data, or author projector output can never pollute the props record that
 * flows into the compiled serializer.
 */
export interface PagePropsRuntime {
  /** The descriptor-less fallback: params + plain-object loader data. */
  defaultPageProps(context: PageContext): ProjectedProps;
  /** The descriptor `props` projector, falling back to the default projection. */
  pageProps(routeModule: unknown, context: PageContext): ProjectedProps;
}

/** The binding the generated-app factory hands {@linkcode createPagePropsRuntime}. */
export interface PagePropsRuntimeDeps {
  /**
   * The canonical dangerous-key set (the factory imports it from the
   * kernel-free /authoring leaf): one rule, no second copy.
   */
  dangerousKeys: ReadonlySet<string>;
}

/**
 * The server function page render seam (alpha15 server lane).
 *
 * A function-page descriptor's `render` is the compiled server constructor
 * function (the component lane lowered the authored TSX into `__h`/`__t`
 * composed code) — props in, final HTML out. Two boundary checks live here
 * because this is the ONE place loader-projected props meet the compiled
 * render:
 *
 * - the render must be a function (`OE_PAGE_FUNCTION_RENDER`) — a descriptor
 *   whose render never went through the compiler has nothing to call;
 * - the props must NOT carry the reserved `children` key
 *   (`OE_PAGE_FUNCTION_PROPS`). The compiled `props.children` channel is
 *   trusted final HTML produced by the COMPILER from a caller's own JSX
 *   children (the same trust level as an `__ssr` result); page props come
 *   from loader/params data, so a `children` key there is a smuggling
 *   attempt and is refused before the render function runs.
 *
 * The synchronous seam returns a string. A thenable is coerced with `String`
 * and is not observed: that is the pre-M14 contract for a value the sync
 * constructors never produced. It is not a new diagnostic, and nothing here
 * attaches to the thenable (a later rejection is not swallowed).
 *
 * Full-await route rendering uses {@link renderFunctionPageAwaited}. Generated
 * entries import that function from this same published module
 * (`@openelement/router/internal/server-runtime`); it is not a private binding.
 * Both seams share {@link readFunctionPageRender}, so the function check,
 * the `children` refusal, and the call itself are not copied.
 */
export function readFunctionPageRender(page: unknown, props: ProjectedProps): unknown {
  const descriptor = (page ?? {}) as { render?: unknown };
  if (typeof descriptor.render !== 'function') {
    throw serveError(
      PageErrorCode.FUNCTION_RENDER,
      '[openElement] the server function page render is not a function — the route module must ' +
        'default-export its page function, and the compiler must have compiled that ' +
        'component function into the route module.',
    );
  }
  if (Object.hasOwn(props, 'children')) {
    throw serveError(
      PageErrorCode.FUNCTION_PROPS,
      '[openElement] the server function page props carry the reserved "children" key, which is ' +
        'the compiler-owned composition channel — rename the loader field; HTML never arrives ' +
        'through page props.',
    );
  }
  return (descriptor.render as (props: ProjectedProps) => unknown)(props);
}

/** True for a Promise or any other thenable. Strings and plain records are not. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

const WHITESPACE_RE = /\s/;

function isWhitespace(char: string): boolean {
  return WHITESPACE_RE.test(char);
}

/**
 * Return the index just past the tag name when `start` begins a custom-element
 * opening tag (`<` + lowercase letter + `[a-z0-9._-]*` containing at least one
 * `-`, followed by whitespace, `/`, or `>`), or `-1` otherwise.
 */
function scanCustomElementTagEnd(html: string, start: number): number {
  if (html[start] !== '<') return -1;
  let pos = start + 1;
  const first = html.charCodeAt(pos);
  if (!(first >= 0x61 /* a */ && first <= 0x7a /* z */)) return -1;
  pos += 1;
  let sawHyphen = false;
  while (pos < html.length) {
    const code = html.charCodeAt(pos);
    if (code === 0x2d /* - */) {
      sawHyphen = true;
      pos += 1;
      continue;
    }
    if (
      (code >= 0x61 && code <= 0x7a) /* a-z */ ||
      (code >= 0x30 && code <= 0x39) /* 0-9 */ ||
      code === 0x2e /* . */ ||
      code === 0x5f /* _ */
    ) {
      pos += 1;
      continue;
    }
    break;
  }
  if (!sawHyphen || pos >= html.length) return -1;
  const terminator = html[pos]!;
  if (terminator !== '/' && terminator !== '>' && !isWhitespace(terminator)) return -1;
  return pos;
}

/**
 * Whether `openTag` (the opening tag after its tag name) already carries
 * `PAGE_ROOT_ATTRIBUTE` as a complete attribute name: preceded by the start of
 * the slice or whitespace and followed by whitespace, `=`, or the end.
 */
function hasPageRootAttribute(openTag: string): boolean {
  let from = 0;
  while (from < openTag.length) {
    const at = openTag.indexOf(PAGE_ROOT_ATTRIBUTE, from);
    if (at === -1) return false;
    const end = at + PAGE_ROOT_ATTRIBUTE.length;
    const beforeOk = at === 0 || isWhitespace(openTag[at - 1]!);
    const afterOk = end === openTag.length || isWhitespace(openTag[end]!) || openTag[end] === '=';
    if (beforeOk && afterOk) return true;
    from = at + 1;
  }
  return false;
}

/**
 * A direct function page whose root is a custom element renders that host as
 * the page root: the enhanced-form morph must preserve it (with its nested
 * island state) and update its DSD shadow tree in place. The generated-element
 * page lane already marks its host through the route classifier; a direct page
 * returns HTML from the compiled constructor, so mark the leading top-level
 * custom-element host here. Plain document roots (`<main>`, `<article>`, …)
 * have no hyphen and are untouched.
 *
 * Every step is a linear scan: `markFunctionPageRoot` receives untrusted render
 * output, and a backtracking regex over leading comments or tag names can be
 * driven quadratic by hostile HTML.
 */
function markFunctionPageRoot(html: string): string {
  let insertAt = 0;
  while (insertAt < html.length) {
    if (isWhitespace(html[insertAt]!)) {
      insertAt += 1;
      continue;
    }
    if (html.startsWith('<!--', insertAt)) {
      const commentEnd = html.indexOf('-->', insertAt + 4);
      if (commentEnd === -1) return html;
      insertAt = commentEnd + 3;
      continue;
    }
    break;
  }
  const tagNameEnd = scanCustomElementTagEnd(html, insertAt);
  if (tagNameEnd === -1) return html;
  insertAt = tagNameEnd;
  const openEnd = html.indexOf('>', insertAt);
  if (openEnd === -1) return html;
  const openTag = html.slice(insertAt, openEnd);
  if (hasPageRootAttribute(openTag)) return html;
  return `${html.slice(0, insertAt)} ${PAGE_ROOT_ATTRIBUTE}=""${html.slice(insertAt)}`;
}

/**
 * Synchronous server function page render. A sync render returns its HTML
 * string on this turn. A thenable is still `String`'d, matching the previous
 * contract; production routes do not use this function for async components.
 */
export function renderFunctionPage(page: unknown, props: ProjectedProps): string {
  return markFunctionPageRoot(String(readFunctionPageRender(page, props)));
}

/**
 * Full-await server function page render. Published from
 * `@openelement/router/internal/server-runtime` because the generated normal, error,
 * 404, and SSG entries import it from that module. A sync render becomes a
 * fulfilled promise of the same string. A thenable is adopted: fulfillment is
 * coerced with `String` after it settles, and rejection rejects this promise
 * with the original reason. Nothing is built into HTML before that settlement,
 * and a rejection is not caught here.
 */
export function renderFunctionPageAwaited(page: unknown, props: ProjectedProps): Promise<string> {
  const value = readFunctionPageRender(page, props);
  if (isThenable(value)) {
    return Promise.resolve(value).then((settled) => markFunctionPageRoot(String(settled)));
  }
  return Promise.resolve(markFunctionPageRoot(String(value)));
}

/**
 * Binds the page props projection to the generated entry's serialized
 * dangerous-key list. Returns the two projection seams under their generated
 * binding names (`__pageProps` — the entry destructures it).
 */
export function createPagePropsRuntime(deps: PagePropsRuntimeDeps): PagePropsRuntime {
  const { dangerousKeys } = deps;

  function filterPageProps(record: Record<string, unknown>): ProjectedProps {
    const clean: ProjectedProps = {};
    for (const key of Object.keys(record)) {
      if (dangerousKeys.has(key)) continue;
      clean[key] = record[key];
    }
    return clean;
  }

  function defaultPageProps(context: PageContext): ProjectedProps {
    const props: ProjectedProps = {};
    const params = (context.params as Record<string, unknown> | undefined) || {};
    for (const key of Object.keys(params)) {
      if (dangerousKeys.has(key)) continue;
      props[key] = params[key];
    }
    const data = context.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      for (const key of Object.keys(data as Record<string, unknown>)) {
        if (dangerousKeys.has(key)) continue;
        props[key] = (data as Record<string, unknown>)[key];
      }
    }
    return props;
  }

  return {
    defaultPageProps,
    pageProps(routeModule: unknown, context: PageContext): ProjectedProps {
      const module = routeModule as RouteModule | undefined | null;
      const page = module?.default?.openElementPage;
      if (page && typeof (page as { props?: unknown }).props === 'function') {
        const projected = (page.props as (context: PageContext) => unknown)(context);
        return projected && typeof projected === 'object'
          ? filterPageProps(projected as Record<string, unknown>)
          : {};
      }
      return defaultPageProps(context);
    },
  };
}
