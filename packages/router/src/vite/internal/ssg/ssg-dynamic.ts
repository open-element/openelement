/**
 * ssg-dynamic.ts - Route expansion
 *
 * Handles dynamic route rendering using getStaticPaths() + renderRoute()
 * from the SSR bundle, and i18n locale expansion.
 *
 * renderRoute() defined results are honored here -
 * redirect/notFound pages are skipped (never persisted as 200 pages), and
 * render failures (status >= 500, collected errors, or a renderRoute throw)
 * either abort the build ('fail', default) or are logged and skipped
 * ('warn'), per SsgRenderOptions.dynamicRouteFailure. The expansion returns TWO
 * maps that must not be conflated (V3-M4): the RAW getStaticPaths() answer
 * (every parameter set the author returned) and the subset whose default-locale
 * page was actually written. The i18n expansion renders the raw page set per
 * locale, so a parameter set the default locale skipped via its redirect/404
 * policy still gets its locale copies — the pre-V3-M4 behavior; the written
 * subset remains the output/ISR bookkeeping view.
 *
 * #672: getStaticPaths() throws follow the same dynamicRouteFailure policy in
 * both expansion paths (dynamic routes and i18n locale expansion). So do
 * unresolvable static-path parameter sets (a missing or unsafe parameter —
 * TA-02): they are a page that cannot be prerendered, the same failure class
 * a render failure is, never a policy bypass.
 *
 * Static pages render through the runtime `app.fetch`. Dynamic routes and
 * locale copies use the generated `renderRoute()` for parameters, locale
 * and error boundaries. Both paths share the normalization, classification
 * and file output contract in page-artifact.ts. This module applies
 * `dynamicRouteFailure` to that shared classification.
 */

import { join, relative } from 'pathe';
import { writeBuildOutputFile } from '../build-output-path.ts';
import {
  buildError,
  RouteAuthoringErrorCode,
  SsgDynamicErrorCode,
} from '../../../internal/error-codes.ts';
import type {
  RouteInfoEntry,
  SsgPageOutput,
  SsgRenderEvidence,
  SsgRenderOptions,
} from '@openelement/protocol/ssg';
import { createLogger } from '@openelement/element';
import { formatError } from '@openelement/protocol/errors';
import { resolveDynamicRoutePath } from './ssg-helpers.ts';
import { classifyPageArtifact, dispatchPageRender } from './page-artifact.ts';
import { localePagePath, ownsPageUrl, type SsgRouteLookup } from './page-url-forms.ts';

const log = createLogger('ssg-dynamic');

type RouteInfoItem = RouteInfoEntry;

type RenderRouteFn =
  | ((path: string, opts?: Record<string, unknown>) => Promise<SsgPageOutput>)
  | undefined;

type GetStaticPathsFn = ((path: string) => Promise<Array<Record<string, string>>>) | undefined;

function failurePolicy(options: SsgRenderOptions): 'fail' | 'warn' {
  return options.dynamicRouteFailure ?? 'fail';
}

/**
 * Handle a page render failure according to the configured policy.
 * 'fail' aborts the build; 'warn' logs and skips the page.
 */
function handleRenderFailure(policy: 'fail' | 'warn', context: string, error: unknown): void {
  // Authoring contract violations (OE-ROUTE-*) keep their exact code and are
  // never downgraded to a warning by dynamicRouteFailure: 'warn'.
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && code.startsWith('OE-ROUTE-')) {
    throw error;
  }
  if (policy === 'fail') {
    throw buildError(
      SsgDynamicErrorCode.RENDER_FAILED,
      `[openElement] SSG failed: ${context}: ${formatError(error)}`,
    );
  }
  log.warn(`${context} - skipped: ${formatError(error)}`);
}

/** OE-ROUTE-008: staticPaths() must not return duplicate parameter sets. */
function assertUniqueStaticPathParams(
  route: RouteInfoItem,
  paramsList: Array<Record<string, string>>,
): void {
  if (!Array.isArray(paramsList)) return;
  const seen = new Set<string>();
  for (const params of paramsList) {
    const entries = Object.entries(params ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const key = JSON.stringify(entries);
    if (seen.has(key)) {
      throw buildError(
        RouteAuthoringErrorCode.STATIC_PATHS_DUPLICATE,
        `[${RouteAuthoringErrorCode.STATIC_PATHS_DUPLICATE}] Duplicate staticPaths params on dynamic route "${route.path}": ${JSON.stringify(
          params,
        )}. Each staticPaths() entry must produce distinct route params (or set render = 'dynamic').`,
      );
    }
    seen.add(key);
  }
}

/**
 * The public request path of one prerendered document: the deployment base
 * (`openElement`/Vite `base`, e.g. `/sub/`) followed by the concrete route
 * path (`resolvedPath` for dynamic routes, the locale-prefixed `targetPath`
 * for i18n copies). The build-time Request handed to loaders uses this path
 * so `request.url`, `url.pathname` and `searchParams` match what a request-time
 * loader observes at the same public URL.
 */
function buildRequestPath(base: string | undefined, targetPath: string): string {
  const raw = base && base.trim() ? base.trim() : '/';
  let pathname = '/';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname;
    } catch {
      pathname = '/';
    }
  } else {
    pathname = raw.startsWith('/') ? raw : `/${raw}`;
  }
  if (!pathname.endsWith('/')) pathname += '/';
  const path = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  return pathname === '/' ? path : `${pathname.slice(0, -1)}${path}`;
}

async function writeRenderedPage(
  routePath: string,
  targetPath: string,
  params: Record<string, string>,
  renderRoute: NonNullable<RenderRouteFn>,
  options: SsgRenderOptions,
  root: string,
  outDir: string,
  locale?: string,
  written?: string[],
): Promise<'written' | 'skipped'> {
  // Build-time loaders/head resolvers receive the concrete public URL the
  // page is written for — including the locale prefix and the deployment
  // `base` — not the route pattern. `request`/`url`/`searchParams` on the
  // loader context all derive from this one Request, keeping SSG and
  // request-time loader contexts on the same value.
  const renderOpts: Record<string, unknown> = {
    params,
    // #968: do NOT pass the global html.title here — the generated
    // renderRoute falls back `title || page.head?.title || document.title`,
    // so a forced global title would short-circuit the route's own
    // head.title on prerendered dynamic routes. Omitting it restores the
    // request-time precedence (route head wins, then the global).
    headExtras: options.headExtras,
    request: new Request(`http://localhost${buildRequestPath(options.base, targetPath)}`),
  };
  if (locale) {
    renderOpts.locale = locale;
    renderOpts.lang = locale;
  } else {
    renderOpts.lang = options.html?.lang;
  }

  const output = await renderRoute(routePath, renderOpts);
  // The ONE artifact contract: the structured owner's result is normalized and
  // classified exactly like a static page's runtime response (page-artifact.ts).
  const outcome = classifyPageArtifact(dispatchPageRender({ kind: 'structured', output }));

  // Failures throw so the caller can apply the fail/warn policy uniformly
  // with renderRoute() throws. A 500 page is never a build artifact.
  if (outcome.kind === 'failure') {
    throw buildError(
      SsgDynamicErrorCode.RENDER_STATUS,
      `render failed (status ${outcome.status})` +
        (outcome.messages.length > 0 ? `: ${outcome.messages.join('; ')}` : ''),
    );
  }
  // Redirect/not-found results are route outcomes, not pages: they must not
  // be persisted as normal 200 output.
  if (outcome.kind === 'redirect') {
    log.warn(
      `Dynamic route: ${targetPath} returned redirect ${outcome.status}` +
        (outcome.location ? ` -> ${outcome.location}` : '') +
        ' - skipped (not written)',
    );
    return 'skipped';
  }
  if (outcome.kind === 'not-found') {
    log.warn(`Dynamic route: ${targetPath} returned 404 not-found - skipped (not written)`);
    return 'skipped';
  }

  const outputDir = join(root, outDir);
  const pageFile = join(outputDir, targetPath, 'index.html');
  writeBuildOutputFile(outputDir, relative(outputDir, pageFile), output.html);
  written?.push(pageFile);

  log.info(
    locale
      ? `i18n: ${targetPath}/index.html`
      : `Dynamic route: ${targetPath} -> ${targetPath}/index.html`,
  );
  return 'written';
}

/**
 * One dynamic expansion's two read-outs (V3-M4). They are different facts and
 * must never be collapsed into one map:
 *
 * - `paramsByRoute` is the RAW `getStaticPaths()` answer, registered for every
 *   dynamic route whose call succeeded — including an empty array and a route
 *   whose default-locale pages were all skipped by the redirect/not-found/
 *   failure policy. This is the page set the locale copies render.
 * - `writtenParamsByRoute` is only the subset whose default-locale page was
 *   actually written (the output-manifest/ISR bookkeeping view).
 */
export interface DynamicRouteExpansion {
  /** The raw `getStaticPaths()` answer per dynamic route (the page set). */
  readonly paramsByRoute: Map<string, Array<Record<string, string>>>;
  /** Only the params whose default-locale page was actually written. */
  readonly writtenParamsByRoute: Map<string, Array<Record<string, string>>>;
}

/**
 * Expand dynamic routes by calling getStaticPaths() and renderRoute()
 * for each parameter set.
 *
 * The raw answer is returned alongside the written subset
 * ({@linkcode DynamicRouteExpansion}) and handed to {@linkcode expandI18nLocales},
 * so a dynamic route's getStaticPaths() answer is invoked once per build, not
 * once more per locale (V3-M4). The locale copies render the RAW answer — the
 * same page set the default-locale pass saw — while only the written subset
 * feeds output bookkeeping.
 *
 * `written` collects the absolute path of every page document this call
 * writes, so the caller can record the run's output (output-manifest.ts).
 */
export async function expandDynamicRoutes(
  dynamicRoutes: RouteInfoItem[],
  renderRoute: RenderRouteFn,
  getStaticPaths: GetStaticPathsFn,
  options: SsgRenderOptions,
  root: string,
  outDir: string,
  written?: string[],
  matchRouteId?: SsgRouteLookup,
): Promise<DynamicRouteExpansion> {
  const paramsByRoute = new Map<string, Array<Record<string, string>>>();
  const writtenParamsByRoute = new Map<string, Array<Record<string, string>>>();
  const policy = failurePolicy(options);

  if (dynamicRoutes.length > 0 && renderRoute && getStaticPaths) {
    for (const route of dynamicRoutes) {
      let paramsList: Array<Record<string, string>>;
      try {
        paramsList = await getStaticPaths(route.path);
        assertUniqueStaticPathParams(route, paramsList);
      } catch (e) {
        handleRenderFailure(policy, `getStaticPaths for ${route.path} failed`, e);
        continue;
      }

      // V3-M4: the answer is registered BEFORE rendering. A route whose pages
      // are all skipped (redirect/not-found/failure) still has a known page
      // set, and the locale copies render exactly that set. Only a failed
      // getStaticPaths() call has no answer, so it falls through to a
      // per-route call in the i18n expansion.
      paramsByRoute.set(route.path, paramsList);

      if (paramsList.length === 0) {
        log.info(`Dynamic route ${route.path} has no static paths - skipping`);
        continue;
      }

      const writtenParams: Array<Record<string, string>> = [];
      for (const params of paramsList) {
        let resolvedPath: string;
        try {
          resolvedPath = resolveDynamicRoutePath(route.path, route.paramNames, params);
        } catch (e) {
          // TA-02: a static-path parameter set that is missing or unsafe is a
          // page that cannot be prerendered — the same failure class a render
          // failure is, so it follows the SAME dynamicRouteFailure policy
          // (:72-75) instead of a warn-and-continue bypass of it.
          handleRenderFailure(
            policy,
            `dynamic route ${route.path} has unresolvable static-path params`,
            e,
          );
          continue;
        }
        if (!ownsPageUrl(matchRouteId, route, resolvedPath)) continue;

        let outcome: 'written' | 'skipped';
        try {
          outcome = await writeRenderedPage(
            route.path,
            resolvedPath,
            params,
            renderRoute,
            options,
            root,
            outDir,
            undefined,
            written,
          );
        } catch (e) {
          handleRenderFailure(policy, `dynamic route ${resolvedPath} could not be rendered`, e);
          continue;
        }
        if (outcome === 'written') writtenParams.push(params);
      }

      // Output/ISR bookkeeping happens only after rendering, and only for
      // pages that were actually written.
      if (writtenParams.length > 0) {
        writtenParamsByRoute.set(route.path, writtenParams);
      }
    }
  }

  return { paramsByRoute, writtenParamsByRoute };
}

/**
 * Expand rendered pages for each locale when i18n is configured.
 *
 * For each locale and each route, re-renders the route with the locale
 * parameter and writes output under /{locale}/{path}/index.html.
 *
 * `written` collects the absolute path of every page document this call
 * writes, so the caller can record the run's output (output-manifest.ts).
 */
export async function expandI18nLocales(
  evidence: Pick<SsgRenderEvidence, 'i18nOptions'>,
  renderRoute: RenderRouteFn,
  routeInfo: RouteInfoItem[],
  getStaticPaths: GetStaticPathsFn,
  options: SsgRenderOptions,
  root: string,
  outDir: string,
  written?: string[],
  /**
   * The dynamic expansion's RAW getStaticPaths() answer (the page set), keyed
   * by route path (V3-M4): every locale renders exactly the parameter sets the
   * default-locale pass saw — including a parameter set whose default-locale
   * page was skipped by the redirect/not-found/failure policy, and including
   * an empty answer. Absent (a direct unit call, or no dynamic expansion ran)
   * keeps the per-route call.
   */
  paramsByRoute?: ReadonlyMap<string, Array<Record<string, string>>>,
  matchRouteId?: SsgRouteLookup,
): Promise<void> {
  const i18nOpts = evidence.i18nOptions || null;
  if (!i18nOpts || !renderRoute) return;

  const locales = [...new Set(i18nOpts.locales)];
  if (locales.length <= 1) return;
  const policy = failurePolicy(options);

  log.info(`i18n: expanding for locales: ${locales.join(', ')}`);
  for (const locale of locales) {
    if (locale === i18nOpts.defaultLocale) continue;
    for (const route of routeInfo) {
      let paramsList: Array<Record<string, string>>;
      if (!route.isDynamic) {
        paramsList = [{}];
      } else if (paramsByRoute?.has(route.path) === true) {
        // V3-M4: the default-locale dynamic expansion already invoked this
        // route's getStaticPaths() — reuse the raw answer, not only the subset
        // whose default-locale page happened to be written. The render below
        // applies the redirect/not-found/failure policy per locale exactly as
        // the default-locale pass did.
        paramsList = paramsByRoute.get(route.path)!;
      } else if (getStaticPaths) {
        try {
          paramsList = await getStaticPaths(route.path);
          assertUniqueStaticPathParams(route, paramsList);
        } catch (e) {
          // #672: getStaticPaths failures follow the same dynamicRouteFailure
          // policy as render failures (see expandDynamicRoutes).
          handleRenderFailure(policy, `i18n: getStaticPaths for ${route.path} failed`, e);
          continue;
        }
      } else {
        continue;
      }
      if (paramsList.length === 0) continue;

      for (const params of paramsList) {
        let resolvedPath: string;
        try {
          resolvedPath = resolveDynamicRoutePath(route.path, route.paramNames, params);
        } catch (e) {
          // TA-02 (i18n twin): the same policy as the dynamic-route path
          // above — an unsafe/missing parameter set follows the configured
          // dynamicRouteFailure policy, never a warn-and-continue bypass.
          handleRenderFailure(
            policy,
            `i18n: dynamic route ${route.path} has unresolvable static-path params`,
            e,
          );
          continue;
        }

        const targetPath = localePagePath(resolvedPath, locale, locales);
        if (targetPath === undefined || !ownsPageUrl(matchRouteId, route, targetPath, locale)) {
          continue;
        }

        try {
          await writeRenderedPage(
            route.path,
            targetPath,
            params,
            renderRoute,
            options,
            root,
            outDir,
            locale,
            written,
          );
        } catch (e) {
          handleRenderFailure(
            policy,
            `i18n locale ${locale} on ${resolvedPath} could not be rendered`,
            e,
          );
        }
      }
    }
  }
}
