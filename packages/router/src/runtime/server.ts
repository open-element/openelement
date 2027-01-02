import { AsyncLocalStorage } from 'node:async_hooks';
import { trustedHtml } from '@openelement/element/html';
import type { HydrateStrategy } from '@openelement/protocol/island';
import { isForbiddenPropKey } from '@openelement/protocol/security';
import { URLPattern as PolyfillURLPattern } from 'urlpattern-polyfill/urlpattern';
import {
  isActionFailure,
  isRedirectResponse,
  type ActionContext,
  type ErrorBoundaryProps,
  type LoaderContext,
  type Middleware,
  type PageProps,
} from '../authoring.ts';
import { renderDocument, renderDocumentStream, type DocumentOptions } from '../document.ts';
import {
  createCorsMiddleware,
  csrfResponse,
  isCsrfAllowed,
  type CsrfOptions,
  type FetchMiddleware,
} from '../middleware.ts';
import type {
  HeadEntry,
  HeadScript,
  IslandUsage,
  RouteHead,
  SiteHeadOptions,
  SpeculationRulesOption,
} from '../types.ts';
import type { HttpHandler } from '../http.ts';
import {
  createRenderTracker,
  installIslandTrackerHook,
  installTrackerStorage,
  runWithRenderTracker,
  type RenderTracker,
  type TrackerStorage,
} from './render-context.ts';

/** One page component function (compiled server component). */
export type PageComponent = (props: PageProps) => unknown;

/** Head resolver context passed to `export const head = (ctx) => ...`. */
export interface HeadResolveContext {
  readonly data?: unknown;
  readonly actionData?: unknown;
  readonly params: Readonly<Record<string, string>>;
  readonly url: URL;
  readonly request: Request;
}

/** Page route module shape (compiled TSX route or hand-authored module). */
export interface PageModule {
  default?: PageComponent;
  loader?: (ctx: LoaderContext) => unknown | Promise<unknown>;
  action?: (ctx: ActionContext) => unknown | Promise<unknown>;
  head?: RouteHead | ((ctx: HeadResolveContext) => RouteHead | Promise<RouteHead>);
  ErrorBoundary?: (props: ErrorBoundaryProps) => unknown;
  render?: string;
  stream?: boolean;
}

/** Alias used by build/dev manifests. */
export type RouteModule = PageModule;

/** API route module exporting HTTP method handlers or a default handler. */
export interface ApiRouteModule {
  GET?: HttpHandler;
  POST?: HttpHandler;
  PUT?: HttpHandler;
  PATCH?: HttpHandler;
  DELETE?: HttpHandler;
  HEAD?: HttpHandler;
  OPTIONS?: HttpHandler;
  default?: HttpHandler;
}

/** Layout module exporting a default component receiving `{ children }`. */
export interface LayoutModule {
  default?: (props: { children: unknown }) => unknown;
}

/** `app/head.tsx` module exporting head entries. */
export interface HeadModule {
  default?: unknown;
}

/** `app/middleware.ts` module exporting a global middleware or list. */
export interface MiddlewareModule {
  default?: Middleware | readonly Middleware[];
  middleware?: Middleware | readonly Middleware[];
}

/** Lazy module value: direct module object, promise, or loader function. */
export type AsyncModule<T> = T | Promise<T> | (() => T | Promise<T>);

/** One island asset mapping. */
export interface IslandAsset {
  script?: string;
  css?: string;
  styles?: readonly string[];
  moduleId?: string;
}

/** Island loader descriptor passed to the document head. */
export interface IslandLoaderConfig {
  src: string;
  registry: Readonly<Record<string, string>>;
}

/** Assets used by one rendered page. */
export interface PageAssets {
  stylesheets: readonly string[];
  islandLoader?: IslandLoaderConfig;
  formEnhanceScript?: string;
  extraScripts?: readonly HeadScript[];
}

/** Per-page asset resolver override (used by dev server). */
export interface DocumentAssetsResolver {
  (usage: { islands: readonly IslandUsage[]; formEnhanced: boolean }): PageAssets;
}

/** One page route entry in the server manifest. */
export interface PageRouteManifest {
  path: string;
  file?: string;
  module?: AsyncModule<PageModule>;
  html?: string;
  head?: RouteHead;
  render?: string;
  stream?: boolean;
  isNotFound?: boolean;
  handler?: (request: Request, params: Record<string, string>) => Response | Promise<Response>;
}

/** One API route entry in the server manifest. */
export interface ApiRouteManifest {
  path: string;
  file?: string;
  methods?: readonly string[];
  module?: AsyncModule<ApiRouteModule>;
  handler?: HttpHandler;
}

/** Server manifest consumed by {@link createOpenElementHandler}. */
export interface OpenElementManifest {
  routes: readonly PageRouteManifest[];
  apiRoutes?: readonly ApiRouteManifest[];
  layout?: AsyncModule<LayoutModule>;
  appHead?: AsyncModule<HeadModule>;
  middleware?: AsyncModule<MiddlewareModule>;
  siteHead?: SiteHeadOptions;
  base?: string;
  speculationRules?: SpeculationRulesOption;
  viewTransitions?: boolean;
  dev?: boolean;
  devScripts?: readonly HeadScript[];
  islandAssets?: Readonly<Record<string, IslandAsset>>;
  islandStrategies?: Readonly<Record<string, HydrateStrategy>>;
  islandLoaderScript?: string | null;
  formEnhanceScript?: string | null;
  globalStylesheets?: readonly string[];
  resolveAssets?: DocumentAssetsResolver;
  csrf?: false | CsrfOptions;
  allowedOrigins?: readonly string[];
  corsOrigin?: string | readonly string[];
  onError?: (error: unknown) => void;
}

interface PatternGroups {
  readonly pathname?: { readonly groups?: Record<string, string | undefined> };
}
interface PatternLike {
  exec(input: string): PatternGroups | null;
}
type PatternCtor = new (init: { pathname: string }) => PatternLike;

interface CompiledRoute<T> {
  readonly route: T;
  readonly score: number;
  readonly index: number;
  readonly pattern: PatternLike;
}

interface SharedTrackerStorage extends TrackerStorage {
  readonly als: AsyncLocalStorage<RenderTracker>;
}

const ALS_KEY: symbol = Symbol.for('openelement.tracker-als.v1');

interface RenderReport {
  readonly path: string;
  readonly islands: readonly string[];
  readonly islandDetails?: readonly { readonly tag: string; readonly activate: string }[];
  readonly formEnhanced: boolean;
  readonly scripts: readonly string[];
  readonly stylesheets: readonly string[];
}

function sharedTrackerStorage(): TrackerStorage {
  const holder = globalThis as unknown as Record<symbol, SharedTrackerStorage | undefined>;
  let shared = holder[ALS_KEY];
  if (!shared) {
    const als = new AsyncLocalStorage<RenderTracker>();
    shared = {
      als,
      run: <T>(tracker: RenderTracker, fn: () => T): T => als.run(tracker, fn),
      getStore: (): RenderTracker | undefined => als.getStore(),
    };
    holder[ALS_KEY] = shared;
  }
  installTrackerStorage(shared);
  return shared;
}

function patternCtor(): PatternCtor {
  const native = (globalThis as unknown as { URLPattern?: unknown }).URLPattern;
  if (typeof native === 'function') return native as PatternCtor;
  return PolyfillURLPattern as unknown as PatternCtor;
}

function routeScore(path: string): number {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  let score = segments.length;
  for (const segment of segments) {
    if (segment === '*' || segment.includes('*')) score -= 100;
    else if (segment.startsWith(':')) score += 10;
    else score += 100;
  }
  return score;
}

function compileRoutes<T extends { path: string }>(
  routes: readonly T[],
  ctor: PatternCtor,
): Array<CompiledRoute<T>> {
  return routes
    .map((route, index) => ({
      route,
      index,
      score: routeScore(route.path),
      pattern: new ctor({ pathname: route.path }),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

function matchCompiled<T>(
  compiled: ReadonlyArray<CompiledRoute<T>>,
  url: URL,
): { route: T; params: Record<string, string> } | null {
  const tryMatch = (href: string): { route: T; params: Record<string, string> } | null => {
    for (const entry of compiled) {
      const result = entry.pattern.exec(href);
      if (!result) continue;
      const params = Object.create(null) as Record<string, string>;
      for (const [key, value] of Object.entries(result.pathname?.groups ?? {})) {
        if (value === undefined || /^\d+$/.test(key) || isForbiddenPropKey(key)) continue;
        try {
          params[key] = decodeURIComponent(value);
        } catch {
          params[key] = value;
        }
      }
      return { route: entry.route, params };
    }
    return null;
  };
  const direct = tryMatch(url.href);
  if (direct) return direct;
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    const trimmed = new URL(url.href);
    let end = url.pathname.length;
    while (end > 1 && url.pathname.charCodeAt(end - 1) === 47) end--;
    trimmed.pathname = url.pathname.slice(0, end) || '/';
    return tryMatch(trimmed.href);
  }
  return null;
}

async function resolveModule<T>(value: AsyncModule<T>): Promise<T> {
  if (typeof value === 'function') return await (value as () => T | Promise<T>)();
  return await value;
}

function toResponse(value: unknown): Response {
  if (value instanceof Response) return value;
  if (value === undefined || value === null) {
    return new Response(null, { status: 204 });
  }
  if (typeof value === 'string') {
    return new Response(value, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  if (typeof value === 'object' && !(value instanceof Uint8Array)) {
    return Response.json(value);
  }
  return new Response(String(value), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function disposeHeadResponse(response: Response): Response {
  if (response.status === 0) return response;
  void response.body?.cancel().catch(() => {});
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function normalizeMiddlewareList(module: MiddlewareModule): Middleware[] {
  const raw = module.default ?? module.middleware;
  if (!raw) return [];
  return Array.isArray(raw) ? [...(raw as readonly Middleware[])] : [raw as Middleware];
}

function extractHeadEntries(module: HeadModule): HeadEntry[] {
  const value = module.default;
  if (!value) return [];
  if (Array.isArray(value)) return value as HeadEntry[];
  if (typeof value === 'object') return [value as HeadEntry];
  return [];
}

function resolvePageAssets(
  manifest: OpenElementManifest,
  islands: readonly IslandUsage[],
  formEnhanced: boolean,
): PageAssets {
  if (manifest.resolveAssets) return manifest.resolveAssets({ islands, formEnhanced });
  const stylesheets: string[] = [];
  const registry: Record<string, string> = {};
  for (const usage of islands) {
    const asset = manifest.islandAssets?.[usage.tag];
    if (!asset) continue;
    if (asset.css) stylesheets.push(asset.css);
    if (asset.styles) stylesheets.push(...asset.styles);
    if (asset.script) registry[usage.tag] = asset.script;
  }
  const hasRegistry = Object.keys(registry).length > 0;
  return {
    stylesheets: [...new Set(stylesheets)],
    ...(hasRegistry && manifest.islandLoaderScript
      ? { islandLoader: { src: manifest.islandLoaderScript, registry } }
      : {}),
    ...(formEnhanced && manifest.formEnhanceScript
      ? { formEnhanceScript: manifest.formEnhanceScript }
      : {}),
  };
}

function reportRender(report: RenderReport): void {
  const hook = (globalThis as unknown as { __oeOnPageRendered?: (value: RenderReport) => void })
    .__oeOnPageRendered;
  hook?.(report);
}

function collectScriptSrcs(
  manifest: OpenElementManifest,
  assets: PageAssets,
  routeScripts: readonly HeadScript[],
): string[] {
  const srcs: string[] = [];
  for (const script of [...(manifest.siteHead?.scripts ?? []), ...routeScripts]) {
    if (typeof script.src === 'string') srcs.push(script.src);
  }
  if (assets.islandLoader) srcs.push(assets.islandLoader.src);
  if (assets.formEnhanceScript) srcs.push(assets.formEnhanceScript);
  for (const script of assets.extraScripts ?? []) {
    if (typeof script.src === 'string') srcs.push(script.src);
  }
  return [...new Set(srcs)];
}

function errorPage(status: number, title: string, message: string): Response {
  const html = renderDocument({
    title,
    body: `<main><h1>${status}</h1><p>${message}</p></main>`,
  });
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function actionFormData(request: Request): () => Promise<FormData> {
  let pending: Promise<FormData> | undefined;
  return (): Promise<FormData> => {
    pending ??= request.formData();
    return pending;
  };
}

/**
 * Create a WinterCG `(request: Request) => Promise<Response>` handler from a
 * route manifest. Handles middleware, API routes, CSRF, loaders/actions,
 * per-request island tracking, layout wrapping, and streaming SSR.
 */
export function createOpenElementHandler(
  manifest: OpenElementManifest,
): (request: Request) => Promise<Response> {
  installIslandTrackerHook();
  sharedTrackerStorage();
  const ctor = patternCtor();
  const pageRoutes = compileRoutes(manifest.routes, ctor);
  const apiRoutes = compileRoutes(manifest.apiRoutes ?? [], ctor);
  const notFoundRoute =
    manifest.routes.find((route) => route.isNotFound === true || route.path === '/404') ?? null;
  const base = manifest.base && manifest.base !== '/' ? manifest.base : '';

  const corsMiddleware: FetchMiddleware | null =
    manifest.corsOrigin !== undefined
      ? createCorsMiddleware({ origin: manifest.corsOrigin })
      : null;

  const stripBase = (pathname: string): string => {
    if (!base) return pathname;
    const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
    if (pathname === prefix) return '/';
    if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
    return pathname;
  };

  const renderError = (error: unknown): Response => {
    try {
      manifest.onError?.(error);
    } catch {
      // ignore telemetry failures
    }
    if (manifest.dev === true) {
      const message = error instanceof Error ? error.message : String(error);
      return errorPage(500, '500 — Internal Server Error', message.replaceAll('<', '&lt;'));
    }
    return errorPage(500, '500 — Internal Server Error', 'Internal Server Error');
  };

  const renderPageRoute = async (
    request: Request,
    matched: { route: PageRouteManifest; params: Record<string, string> },
    forcedStatus?: number,
  ): Promise<Response> => {
    const { route, params } = matched;
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    if (route.handler) {
      const handled = await route.handler(request, params);
      if (method === 'HEAD') return disposeHeadResponse(handled);
      return handled;
    }
    if (route.html !== undefined) {
      const trimmed = route.html.trimStart().toLowerCase();
      let html: string;
      if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
        html = route.html;
      } else {
        const appHeadEntries =
          manifest.appHead !== undefined
            ? extractHeadEntries(await resolveModule(manifest.appHead))
            : [];
        html = renderDocument({
          ...(manifest.siteHead ?? {}),
          appHead: appHeadEntries,
          ...(route.head ? { routeHead: route.head } : {}),
          stylesheets: [
            ...(manifest.siteHead?.stylesheets ?? []),
            ...(manifest.globalStylesheets ?? []),
          ],
          scripts: [...(manifest.siteHead?.scripts ?? [])],
          ...(manifest.speculationRules !== undefined
            ? { speculationRules: manifest.speculationRules }
            : {}),
          ...(manifest.viewTransitions !== undefined
            ? { viewTransitions: manifest.viewTransitions }
            : {}),
          ...(manifest.base ? { base: manifest.base } : {}),
          body: route.html,
        });
      }
      return new Response(method === 'HEAD' ? null : html, {
        status: forcedStatus ?? (route.isNotFound || route.path === '/404' ? 404 : 200),
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (!route.module) {
      return errorPage(404, '404 — Not Found', 'Not Found');
    }
    const module = await resolveModule(route.module);
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: module.action ? 'GET, HEAD, POST' : 'GET, HEAD',
        },
      });
    }
    if (method === 'POST' && typeof module.action !== 'function') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' },
      });
    }
    const isNotFound = route.isNotFound === true || route.path === '/404';
    const responseStatus = forcedStatus ?? (isNotFound ? 404 : 200);
    try {
      let data: unknown;
      let actionData: unknown;
      let actionFailure: unknown;
      let status = responseStatus;

      if (method === 'POST') {
        const actionCtx: ActionContext = {
          request,
          url,
          params,
          searchParams: url.searchParams,
          formData: actionFormData(request),
        };
        const outcome = await module.action!(actionCtx);
        if (isRedirectResponse(outcome)) {
          return new Response(null, {
            status: outcome.status,
            headers: { Location: outcome.location },
          });
        }
        if (outcome instanceof Response) return outcome;
        if (isActionFailure(outcome)) {
          actionFailure = outcome;
          actionData = outcome.data;
          status = outcome.status;
        } else {
          actionData = outcome;
        }
      }
      if (typeof module.loader === 'function') {
        const loaderCtx: LoaderContext = {
          request,
          url,
          params,
          searchParams: url.searchParams,
        };
        const loaded = await module.loader(loaderCtx);
        if (isRedirectResponse(loaded)) {
          return new Response(null, {
            status: loaded.status,
            headers: { Location: loaded.location },
          });
        }
        if (loaded instanceof Response) {
          return method === 'HEAD' ? disposeHeadResponse(loaded) : loaded;
        }
        data = loaded;
      }

      let resolvedHead: RouteHead | undefined = route.head;
      const moduleHead = module.head;
      if (typeof moduleHead === 'function') {
        resolvedHead = await moduleHead({
          data,
          actionData,
          params,
          url,
          request,
        });
      } else if (moduleHead !== undefined) {
        resolvedHead = moduleHead;
      }

      const tracker = createRenderTracker();
      const pageProps: PageProps = {
        data,
        actionData,
        actionFailure: actionFailure as PageProps['actionFailure'],
        params,
        url,
        request,
      };
      const rendered = await runWithRenderTracker(tracker, async (): Promise<unknown> => {
        if (typeof module.default !== 'function') return '';
        let content = await module.default(pageProps);
        const layoutModule =
          manifest.layout !== undefined ? await resolveModule(manifest.layout) : null;
        if (layoutModule?.default && typeof content === 'string') {
          content = await layoutModule.default({ children: trustedHtml(content) });
        }
        return content;
      });

      let body: unknown = rendered;
      if (typeof rendered === 'string' && manifest.islandAssets) {
        let html = rendered;
        const tracked = new Set(tracker.islands.map((usage) => usage.tag));
        for (const [tag, asset] of Object.entries(manifest.islandAssets)) {
          const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (!new RegExp(`<${escapedTag}(?=[\\s/>])`).test(html)) continue;
          const activate = manifest.islandStrategies?.[tag] ?? 'load';
          if (!tracked.has(tag)) {
            tracker.trackIsland({
              tag,
              moduleId: asset.script ?? tag,
              activate,
            });
          }
          if (manifest.islandStrategies?.[tag] !== undefined) {
            html = html.replace(
              new RegExp(`<${escapedTag}(?=[\\s/>])([^>]*)>`, 'g'),
              (full: string, attrs: string) =>
                /\sdata-oe-activate\s*=/.test(attrs)
                  ? full
                  : `<${tag} data-oe-activate="${activate}"${attrs}>`,
            );
          }
        }
        body = html;
      }
      const assets = resolvePageAssets(manifest, tracker.islands, tracker.formEnhanced);
      const appHeadEntries =
        manifest.appHead !== undefined
          ? extractHeadEntries(await resolveModule(manifest.appHead))
          : [];
      const scripts: HeadScript[] = [
        ...(manifest.siteHead?.scripts ?? []),
        ...(manifest.devScripts ?? []),
        ...(assets.extraScripts ?? []),
      ];
      if (assets.formEnhanceScript) {
        scripts.push({ src: assets.formEnhanceScript, type: 'module' });
      }
      const stylesheets = [
        ...(manifest.siteHead?.stylesheets ?? []),
        ...(manifest.globalStylesheets ?? []),
        ...assets.stylesheets,
      ];
      const docOptions: DocumentOptions = {
        ...(manifest.siteHead ?? {}),
        appHead: appHeadEntries,
        ...(resolvedHead ? { routeHead: resolvedHead } : {}),
        stylesheets,
        scripts,
        ...(manifest.speculationRules !== undefined
          ? { speculationRules: manifest.speculationRules }
          : {}),
        ...(manifest.viewTransitions !== undefined
          ? { viewTransitions: manifest.viewTransitions }
          : {}),
        ...(manifest.base ? { base: manifest.base } : {}),
        ...(assets.islandLoader ? { islandLoader: assets.islandLoader } : {}),
        body: body as DocumentOptions['body'],
      };
      const isAsyncBody =
        route.stream === true ||
        module.stream === true ||
        (body !== null &&
          typeof body === 'object' &&
          (typeof (body as { then?: unknown }).then === 'function' ||
            typeof (body as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] ===
              'function'));
      const scriptSrcs = collectScriptSrcs(manifest, assets, resolvedHead?.scripts ?? []);
      reportRender({
        path: route.path,
        islands: tracker.islands.map((usage) => usage.tag),
        islandDetails: tracker.islands.map((usage) => ({
          tag: usage.tag,
          activate: usage.activate,
        })),
        formEnhanced: tracker.formEnhanced,
        scripts: scriptSrcs,
        stylesheets: [...new Set([...stylesheets, ...(resolvedHead?.stylesheets ?? [])])],
      });
      const headers = { 'Content-Type': 'text/html; charset=utf-8' };
      if (method === 'HEAD') return new Response(null, { status, headers });
      if (isAsyncBody) {
        const stream = renderDocumentStream(docOptions);
        return new Response(stream, { status, headers });
      }
      const html = renderDocument(docOptions);
      return new Response(html, { status, headers });
    } catch (error) {
      if (typeof module.ErrorBoundary === 'function') {
        try {
          const tracker = createRenderTracker();
          const boundaryHtml = await runWithRenderTracker(tracker, async (): Promise<string> => {
            const value = await module.ErrorBoundary!({ error, status: 500 });
            return typeof value === 'string' ? value : String(value ?? '');
          });
          const assets = resolvePageAssets(manifest, tracker.islands, tracker.formEnhanced);
          const html = renderDocument({
            ...(manifest.siteHead ?? {}),
            stylesheets: [
              ...(manifest.siteHead?.stylesheets ?? []),
              ...(manifest.globalStylesheets ?? []),
              ...assets.stylesheets,
            ],
            islandLoader: assets.islandLoader,
            body: boundaryHtml,
          });
          return new Response(method === 'HEAD' ? null : html, {
            status: 500,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        } catch {
          throw error;
        }
      }
      throw error;
    }
  };

  const API_METHODS: ReadonlySet<string> = new Set([
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'HEAD',
    'OPTIONS',
  ]);

  const dispatchApi = async (
    request: Request,
    matched: {
      route: ApiRouteManifest;
      params: Record<string, string>;
    },
  ): Promise<Response> => {
    const { route, params } = matched;
    if (route.handler) {
      const handled = await route.handler(request, params);
      return request.method.toUpperCase() === 'HEAD' ? disposeHeadResponse(handled) : handled;
    }
    if (!route.module) {
      return new Response('Not Found', { status: 404 });
    }
    const module = await resolveModule(route.module);
    const method = request.method.toUpperCase();
    const record = module as unknown as Record<string, unknown>;
    let handler =
      API_METHODS.has(method) && Object.hasOwn(record, method) ? record[method] : undefined;
    if (
      typeof handler !== 'function' &&
      method === 'HEAD' &&
      Object.hasOwn(record, 'GET') &&
      typeof record.GET === 'function'
    ) {
      handler = record.GET;
    }
    const hasMethodExports = [...API_METHODS].some(
      (name) => Object.hasOwn(record, name) && typeof record[name] === 'function',
    );
    if (
      typeof handler !== 'function' &&
      Object.hasOwn(record, 'default') &&
      typeof record.default === 'function'
    ) {
      handler = record.default;
    }
    if (typeof handler !== 'function') {
      if (hasMethodExports) {
        const allow = [...API_METHODS]
          .filter((name) => Object.hasOwn(record, name) && typeof record[name] === 'function')
          .sort();
        if (allow.includes('GET') && !allow.includes('HEAD')) allow.push('HEAD');
        return new Response('Method Not Allowed', {
          status: 405,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Allow: allow.join(', '),
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    }
    const result = await (handler as HttpHandler)(request, params);
    const response = toResponse(result);
    return method === 'HEAD' ? disposeHeadResponse(response) : response;
  };

  const handleTerminal = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const routeUrl = new URL(url.href);
    routeUrl.pathname = stripBase(url.pathname);
    const method = request.method.toUpperCase();
    const mutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    if (mutating && manifest.csrf !== false) {
      const allowed = isCsrfAllowed(
        request,
        typeof manifest.csrf === 'object'
          ? manifest.csrf
          : { ...(manifest.allowedOrigins ? { allowedOrigins: manifest.allowedOrigins } : {}) },
      );
      if (!allowed) return csrfResponse();
    }

    const apiMatch = matchCompiled(apiRoutes, routeUrl);
    if (apiMatch) return dispatchApi(request, apiMatch);

    const pageMatch = matchCompiled(pageRoutes, routeUrl);
    if (pageMatch) {
      return await renderPageRoute(request, pageMatch);
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' },
      });
    }
    if (notFoundRoute) {
      return await renderPageRoute(request, { route: notFoundRoute, params: {} }, 404);
    }
    return errorPage(404, '404 — Not Found', 'Not Found');
  };

  const dispatch = async (request: Request): Promise<Response> => {
    let middleware: Middleware[] = [];
    if (manifest.middleware !== undefined) {
      middleware = normalizeMiddlewareList(await resolveModule(manifest.middleware));
    }
    const chain: FetchMiddleware[] = [];
    if (corsMiddleware) chain.push(corsMiddleware);
    chain.push(...middleware);
    let index = -1;
    const next = async (): Promise<Response> => {
      index += 1;
      const current = chain[index];
      if (!current) return handleTerminal(request);
      return await current(request, next);
    };
    return next();
  };

  return async (request: Request): Promise<Response> => {
    try {
      return await dispatch(request);
    } catch (error) {
      return renderError(error);
    }
  };
}
