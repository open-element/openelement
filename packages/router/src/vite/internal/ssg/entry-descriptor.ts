/** Build the entry descriptor and SSR admission plan from scanned project metadata. */
import type { EntryDescriptorOptions } from './entry-descriptor-options.ts';
import { buildEntryImports } from './entry-imports.ts';
import { buildIslandDecls } from './entry-island-decls.ts';
import type {
  ApiRouteDecl,
  CorsOriginConfig,
  DocumentConfig,
  EntryDescriptor,
  ImportDecl,
  MiddlewareDecl,
  PageRouteDecl,
  RendererDecl,
} from '@openelement/protocol/ssg';
import { DEFAULT_ISLANDS_DIR, DEFAULT_ROUTES_DIR } from '../paths.ts';
import { fileToTagName } from './route-scanner.ts';
import type { ScannedRouteEntry } from './route-scanner.ts';
import { selectRendererAdapter } from './renderer-adapter.ts';
import {
  buildPageClassificationContext,
  classifyPageRoute,
  type GeneratedElementPageFact,
  type PageKindCarrier,
} from './page-classification.ts';
import type { RouteDocumentStyleLinks } from './entry-route-helpers.ts';
import { buildLayoutPlan, normalizeLayoutImport } from './layout-plan.ts';
import { buildError, DescriptorErrorCode } from '../../../internal/error-codes.ts';

export { buildSsrAdmissionPlan } from './ssr-admission-plan.ts';

export function buildEntryDescriptor(
  routes: ScannedRouteEntry[],
  options: EntryDescriptorOptions = {},
): EntryDescriptor {
  const routesDir = options.routesDir || DEFAULT_ROUTES_DIR;
  const islandsDir = options.islandsDir || DEFAULT_ISLANDS_DIR;
  const isSSG = options.ssg === true;
  const adapter = selectRendererAdapter(options.renderer);

  // --- Imports ---
  const imports: ImportDecl[] = buildEntryImports(routes, options, adapter);

  const mw = options.middleware;

  // --- Middleware ---
  const middleware: MiddlewareDecl[] = [];

  if (mw?.requestId !== false) {
    middleware.push({
      kind: 'requestId',
      comment: '1. Request ID - base for logging and error tracking',
    });
  }
  if (mw?.logger !== false) {
    middleware.push({
      kind: 'logger',
      comment: '2. Logger - structured request logging',
    });
  }
  if (mw?.cors !== false) {
    let corsOrigin: CorsOriginConfig | undefined;
    if (mw?.corsOrigin !== undefined) {
      if (typeof mw.corsOrigin === 'function') {
        throw buildError(
          DescriptorErrorCode.CORS,
          '[openElement] middleware.corsOrigin no longer accepts a function ' +
            '(Alpha.1 breaking change: function config is never serialized into the generated entry). ' +
            'Move the origin callback into a module that default-exports ' +
            '(origin: string) => string | undefined and pass its path as middleware.corsOriginModule.',
        );
      }
      if (typeof mw.corsOrigin !== 'string' && !Array.isArray(mw.corsOrigin)) {
        throw buildError(
          DescriptorErrorCode.CORS,
          `[openElement] middleware.corsOrigin must be a string or an array of strings; got ${typeof mw.corsOrigin}.`,
        );
      }
      corsOrigin = mw.corsOrigin;
    }
    let corsOriginModule: string | undefined;
    if (mw?.corsOriginModule !== undefined) {
      if (typeof mw.corsOriginModule !== 'string') {
        throw buildError(
          DescriptorErrorCode.CORS,
          '[openElement] middleware.corsOriginModule must be a module path (string) to a module ' +
            `that default-exports (origin: string) => string | undefined; got ${typeof mw.corsOriginModule}.`,
        );
      }
      if (corsOrigin !== undefined) {
        throw buildError(
          DescriptorErrorCode.CORS,
          '[openElement] middleware.corsOrigin and middleware.corsOriginModule are mutually ' +
            'exclusive: pass static origin data via corsOrigin OR a callback module via ' +
            'corsOriginModule, not both.',
        );
      }
      corsOriginModule = normalizeLayoutImport(mw.corsOriginModule);
    }
    middleware.push({
      kind: 'cors',
      comment: '3. CORS - Web Standards (no process.env)',
      config: {
        corsOrigin,
        corsOriginModule,
        warnOnDefaultCors: options.warnOnDefaultCors !== false,
      },
    });
  }
  if (mw?.securityHeaders !== false) {
    middleware.push({
      kind: 'securityHeaders',
      comment: '4. Security headers',
    });
  }
  if (mw?.csp) {
    middleware.push({
      kind: 'csp',
      comment: '5. Content Security Policy',
      config: { csp: mw.csp },
    });
  }

  // --- Fetch middleware (#858) ---
  // Module contract (Alpha.1): each entry is a path to a module that
  // default-exports a Middleware. The generated entry imports the module, so
  // middleware can close over module scope and import dependencies — no
  // source serialization, no self-containment constraint.
  const fetchMiddleware = (mw?.use ?? []).map((entry, index) => {
    if (typeof entry !== 'string') {
      throw buildError(
        DescriptorErrorCode.MIDDLEWARE_USE,
        `[openElement] middleware.use[${index}] must be a module path (string) to a module that ` +
          `default-exports a Middleware (request: Request, next: () => Promise<Response>) => ` +
          `Promise<Response>; got ${typeof entry}. ` +
          'Function values are no longer supported (Alpha.1 breaking change: function config is ' +
          'never serialized into the generated entry). Move the middleware into its own module ' +
          "(e.g. './app/middleware/auth.ts') and pass the module path.",
      );
    }
    return normalizeLayoutImport(entry);
  });

  // Islands inputs are read here because the build-time page-kind
  // classification below needs the local island identities (see the block).
  const islandTagNames = options.islandTagNames || [];
  const islandFiles = options.islandFiles || [];
  const islandMeta = options.islandMeta || {};

  // --- Build-time page-kind classification (M11-1) ---
  // The route scan recorded the compiler-owned page facts; this descriptor
  // build is the first point where the local island identities (the
  // generated-element lane's owner evidence) are all available, so the
  // classification runs here — at build time, from the recorded module facts,
  // never from a runtime module-shape read. The verdict rides each page
  // declaration as build-only metadata (`PageKindCarrier`); the public
  // `PageRouteDecl` protocol type is unchanged.
  // ONE page-classification context builder (shared with the client build's
  // generated-page island reachability seed; P6: no second islands mapping).
  const pageClassificationContext = buildPageClassificationContext({
    routesDir,
    islandsDir,
    islandTagNames,
    islandFiles,
    islandMeta,
    // P-4 fix: the declared-component map is the AUTHORED answer to "is this
    // module a component?", which the islands list can only answer by path. Both
    // are handed in; the classifier prefers the declaration and falls back to
    // the convention, so a module without a sidecar keeps its old verdict.
    ...(options.declaredElementTags === undefined
      ? {}
      : { declaredTags: options.declaredElementTags }),
    ...(options.declaredElementHostExports === undefined
      ? {}
      : { declaredHostExports: options.declaredElementHostExports }),
    ...(options.declaredElementHostIdentities === undefined
      ? {}
      : { declaredHostIdentities: options.declaredElementHostIdentities }),
    resolveHostIdentity: (moduleId, tagName) => {
      // The full identity first: it is the only carrier that can name a
      // `missing-producer` / `light-producer` (the honest refusal reason for a
      // generated page root). It is also where the post-recipe-scan
      // re-resolution lands a composing module's real producer identity.
      const identity = options.declaredElementHostIdentities?.get(moduleId);
      if (identity !== undefined) return identity;
      const producer = options.declaredElementHostExports?.get(moduleId);
      // A recorded producer name is the only identity the scan keeps; a module
      // WITHOUT one is a lawful light lane, which classification refuses for a
      // page root (no host producer to render). Never guess a kind.
      return producer === undefined
        ? { kind: 'light-no-producer', component: tagName }
        : { kind: 'producer', component: tagName, ssrHostExport: producer };
    },
  });

  // --- Routes ---
  const apiRoutes: ApiRouteDecl[] = routes
    .filter((r) => r.type === 'api' && !r.special)
    .map((r) => ({
      kind: 'api' as const,
      path: r.path,
      varName: `$${r.varName}`,
      filePath: r.filePath,
      importPath: `/${routesDir}/${r.filePath}`,
    }));

  const pageRoutes: PageRouteDecl[] = routes
    .filter((r) => r.type === 'page' && !r.special)
    .map((r) => {
      const isDynamic = r.path.includes(':');
      // Param names come from the scanner's filename derivation
      // (RouteEntry.params): re-deriving them from the path pattern turns a
      // catch-all segment `:path{.+}` into the bogus name 'path{.+}' (#1022).
      // The fallback (hand-built descriptors in tests) strips regex bodies.
      const paramNames = isDynamic
        ? (r.params ?? [...r.path.matchAll(/:([^/{]+)(?:\{[^}]*\})?/g)].map((m) => m[1]))
        : [];
      const fallbackTagName = fileToTagName(r.filePath);
      // M11-2: the ONE build-time verdict (kind + generated-page host fact).
      // A generated page's tag IS the island scan's tag — the tag the compiler
      // emitted the class and host producer under — so every downstream
      // expression uses this build fact and never reads `__partProgram`.
      const classification = classifyPageRoute(r, pageClassificationContext);
      const generatedPage: GeneratedElementPageFact | undefined =
        classification.generatedElementPage;
      const pageTag = generatedPage === undefined ? undefined : generatedPage.tagName;
      const pageDecl: PageRouteDecl & PageKindCarrier = {
        kind: 'page' as const,
        path: r.path,
        varName: `$${r.varName}`,
        filePath: r.filePath,
        defaultTagName: pageTag ?? fallbackTagName,
        // #960 (registration decoupling, Option 2) + #1276 (B1.3-F1): a
        // definePage route's tagName export only names a content element and
        // never drives registration. For every page route the generated entry
        // resolves the SSR tag from the route module's compiled Part Program
        // at evaluation time (__resolvePageTag); the tag here is the
        // resolver's path-derived fallback, used only when the class carries
        // no compiled program.
        tagName:
          pageTag ?? (r.definePage === true ? fallbackTagName : r.tagName || fallbackTagName),
        importPath: `/${routesDir}/${r.filePath}`,
        isDynamic,
        paramNames,
        // alpha15 server lane: a server function page carries no element
        // class — the compiled component function is the render, and the
        // entry registers nothing for the route.
        ...(r.functionPage === undefined ? {} : { functionPage: r.functionPage }),
        // Build-only page-kind fact (M11-1/M11-2): route/page generation
        // branches on this instead of a runtime module-shape check. The carrier
        // is cast-free metadata on the protocol declaration object; the public
        // protocol type stays unchanged.
        pageKind: classification.pageKind,
        ...(generatedPage === undefined ? {} : { generatedElementPage: generatedPage }),
      };
      return pageDecl;
    });

  // --- Special files: _renderer.ts / _middleware.ts ---
  const specialRoutes = routes.filter((r) => r.type === 'special');

  const renderers: RendererDecl[] = specialRoutes
    .filter((r) => r.special === 'renderer')
    .map((r) => {
      const scope = r.path.replace(/\/?_renderer$/, '') || '/';
      const depth = scope === '/' ? 0 : scope.split('/').filter(Boolean).length;
      return {
        varName: `$${r.varName}`,
        scope,
        importPath: `/${routesDir}/${r.filePath}`,
        depth,
      };
    })
    .sort((a, b) => b.depth - a.depth);
  // The streamed-page renderer/layout refusals retired with the class lane's
  // stream channel (2026-11-22): the scanner emits no stream manifest, so no
  // descriptor can carry one. Alpha18 owns the replacement carrier.

  const middlewareScopes = specialRoutes
    .filter((r) => r.special === 'middleware')
    .map((r) => ({
      varName: `$${r.varName}`,
      scope: r.path.replace(/\/?_middleware$/, '') || '/',
      importPath: `/${routesDir}/${r.filePath}`,
    }));

  const { islands, ssrAdmissionPlan, cemClassifications } = buildIslandDecls(
    pageRoutes,
    options,
    islandsDir,
  );

  // --- Document ---
  const document: DocumentConfig = {
    lang: options.html?.lang || 'en',
    title: options.html?.title || 'openElement',
    headExtras: options.headExtras || '',
    allowHeadExtrasScripts: options.allowHeadExtrasScripts || false,
  };
  const layout = buildLayoutPlan({
    layout: options.layout,
    layouts: options.layouts,
    declaredTags: options.declaredElementTags,
    declaredHostExports: options.declaredElementHostExports,
  });
  // Streaming boundary, project-level by construction: the generated streamed
  // document is flushed in parts and never passes through __renderLayout
  // (entry-codegen.ts emits __streamBody directly), so a resolved shell would
  // be silently dropped. The descriptor carries no per-route layout — the
  // scan records the manifest, not `route.layout` — so the check cannot be
  // narrowed to the routes that actually resolve a shell; it fails closed for
  // the whole project instead of admitting a descriptor that would only fail
  // at request time. The generated route guard (entry-codegen.ts) keeps the
  // route-level check for descriptors that reach the runtime by another path.
  const reservedTags = new Set([
    ...pageRoutes.map((route) => route.tagName),
    ...islands.map((island) => island.tagName),
    ...(layout.default ? [layout.default.tagName] : []),
    ...Object.values(layout.layouts).flatMap((shell) => (shell ? [shell.tagName] : [])),
  ]);
  // Keep the compiler's host producer for page components and the generated
  // hosts discovered through their side-effect imports. Entry rendering uses
  // this metadata to pair those admitted tags with their server producer.
  const staticComponents = (options.staticComponents ?? []).filter(
    (component) =>
      component.pageComponent === true ||
      component.pageComponentDependency === true ||
      !reservedTags.has(component.tagName),
  );

  const descriptor: EntryDescriptor = {
    isSSG,
    imports,
    middleware,
    ...(fetchMiddleware.length > 0 ? { fetchMiddleware } : {}),
    apiRoutes,
    pageRoutes,
    staticComponents,
    islands,
    // #569: data-open-enhance forms need the client entry even with zero
    // islands; #951: the dev script injection keys on the same condition.
    hasEnhancedForms: routes.some(
      (route) => route.type === 'page' && route.hasEnhancedForms === true,
    ),
    ssrAdmissionPlan,
    cemClassifications,
    renderers,
    middlewareScopes,
    document,
    layout,
    upgradeStrategy: options.upgradeStrategy || 'idle',
    // Single-locale sites carry no i18n on the descriptor, so their generated
    // entry stays byte-identical to pre-i18n output.
    ...(options.i18n ? { i18n: options.i18n } : {}),
  };
  // Build-only side channel (task12): never part of the public protocol shape.
  const routeDocumentLinks = options.routeDocumentStyleLinks;
  if (routeDocumentLinks !== undefined && Object.keys(routeDocumentLinks).length > 0) {
    const sorted: Record<string, readonly string[]> = {};
    for (const route of Object.keys(routeDocumentLinks).sort()) {
      sorted[route] = Object.freeze([...(routeDocumentLinks[route] ?? [])]);
    }
    (
      descriptor as EntryDescriptor & { routeDocumentStyleLinks?: RouteDocumentStyleLinks }
    ).routeDocumentStyleLinks = Object.freeze(sorted);
  }
  return descriptor;
}
