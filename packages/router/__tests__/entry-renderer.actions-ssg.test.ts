/**
 * Action protocol, SSG render/lifecycle and 404/client-script rows.
 *
 * Split from `entry-renderer.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged, so the registered ids are unchanged);
 * shared fixtures live in `entry-renderer-testlib.ts`.
 */

import { expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { resetWarnOnceForTests } from '../../element/src/internal/core/logger.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import { basicRoutes, withSpecialRoutes } from './entry-renderer-testlib.ts';

test('renderEntry: internal page descriptor feeds load and metadata wiring', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  expect(code).toContain('let __page = __pageDefinition($pageIndex)');
  expect(code).toContain(
    'const __data = typeof $pageIndex.loader === "function" ? await $pageIndex.loader(__loadContext) : undefined',
  );
  // v0.44 (ADR-0143): request-scoped data reaches the compiled page ONLY
  // through the descriptor's props projector — the compiled serializer maps
  // declared compiled properties onto the host; the legacy __openElement*
  // host-prop channel is gone (the #1129/#1130 guarantee is structural).
  // #1326: the request-scoped context is built once and feeds both the props
  // projector and the resolved-Document seam. ADR-0172: the locale is
  // derived only when the project declared i18n, so a single-locale site
  // leaves it undefined and the configured head.lang keeps its contract.
  expect(code).toContain(
    'const __pageContext = { data: __data, actionData: undefined, params: __params, request: c.req.raw, locale: __locales.length > 0 ? __localeFromPath(__locales, c.req.path, __getDefaultLocale()) : undefined, route: __routeContext, meta: __routeMetaValue };',
  );
  expect(code).toContain('const __doc = __resolvePageDocument(__page.head, __pageContext);');
  expect(code).toContain(
    "import { resolvePageDocument as __resolvePageDocument } from '@openelement/router/internal/document'",
  );
  expect(code).toContain('__ssr(__tag, __pageProps($pageIndex, __pageContext)');
  expect(code.includes('__openElementData')).toBeFalsy();
  expect(code.includes('module?.meta')).toEqual(false);
  // Named layouts (ADR-0123): the descriptor's route.layout is the producer
  // for the routeMeta.layout the layout resolver reads. The extractor is
  // imported runtime (ADR-0160 rule a); the entry pins the import binding.
  expect(code).toContain(
    "import { routeMeta as __routeMeta } from '@openelement/router/internal/server-runtime'",
  );
  expect(code).toContain('title: __doc.title || "openElement"');
  expect(code).toContain('meta: { description: __doc.description, tags: __doc.meta },');
  expect(code).toContain('links: __doc.links,');
  expect(code).toContain('structuredData: __doc.structuredData || [],');
  expect(code).toContain('dangerouslyHeadFragments: __doc.dangerouslyHeadFragments || [],');
  // The page-definition extractor is imported runtime (ADR-0160 rule a):
  // the entry pins the binding, not a local function body.
  expect(code).toContain(
    "import { pageDefinition as __pageDefinition } from '@openelement/router/internal/server-runtime'",
  );
  // The lifecycle guards stay the authoring imports; the action protocol
  // constants and classifier moved into the server-runtime action module
  // (ADR-0160 rule a, #1470 block c).
  expect(code).toContain(
    "import { isOpenElementNotFound as __isOpenElementNotFound } from '@openelement/router';",
  );
  expect(code).toContain(
    "import { readOpenElementRedirect as __readOpenElementRedirect, readOpenElementRedirectResponse as __readOpenElementRedirectResponse } from '@openelement/router/internal/server-runtime';",
  );
  expect(code.includes('function __isOpenElementRedirect(error) {')).toBeFalsy();
  expect(code.includes('function __readOpenElementRedirect(error) {')).toBeFalsy();
  expect(code.includes('function __readOpenElementRedirectResponse(response) {')).toBeFalsy();
  expect(code.includes('function __isOpenElementNotFound(error) {')).toBeFalsy();
  expect(code).toContain(
    'data = typeof info.module.loader === "function" ? await info.module.loader(loadContext) : undefined;',
  );
  expect(code).toContain('__pageProps(info.module, __pageContext)');
  expect(code).toContain('const __doc = __resolvePageDocument(page.head, __pageContext);');
  expect(code).toContain('filePath: "index.ts"');
  expect(code).toContain(
    'rendering: ($pageIndex.render || __pageDefinition($pageIndex).renderIntent?.mode || "static")',
  );
  expect(code).toContain('title: title || __doc.title || "openElement"');
  // #1217: ISR semantics were removed in v0.44 — generated route metadata
  // must not carry a revalidate field.
  expect(code.includes('revalidate')).toBeFalsy();
});

test('renderEntry: lifecycle control produces redirect and not-found responses', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  expect(code).toContain('const __redirect = __readOpenElementRedirect(err);');
  expect(code).toContain('return c.redirect(__redirect.location, __redirect.status)');
  expect(code).toContain('__statusHtml("404 Not Found", err.message || "Not Found")');
  expect(code).toContain('const __redirect = __readOpenElementRedirect(error);');
  expect(code).toContain('redirect: { location: __redirect.location, status: __redirect.status }');
  expect(code).toContain('notFound: true');
  // The retired descriptor `error` projector seam is gone; without an
  // `_error.tsx` boundary the catch path stays on the built-in 500 fallback.
  expect(code.includes('__pageErrorProps')).toBeFalsy();
  expect(code.includes('typeof __page.error')).toBeFalsy();
  expect(code.includes('__resolveErrorBoundary')).toBeFalsy();
});

test('renderEntry: SSG renderRoute falls back to the built-in 500 without an _error boundary', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  expect(code.includes('__pageErrorProps')).toBeFalsy();
  expect(code.includes('typeof page.error')).toBeFalsy();
  expect(code.includes('__resolveErrorBoundary')).toBeFalsy();
  expect(code).toContain(
    'return { html, status: 500, errors: [renderError], componentCount: 0, renderTimeMs };',
  );
  expect(code).toContain('__statusHtml("500 Internal Server Error", detail)');
  // The routeInfo emission no longer carries the dead streaming contract.
  expect(code.includes('renderIntent?.streaming')).toBeFalsy();
});

test('renderEntry: SSG renderRoute renders the nearest _error boundary on failure', () => {
  const routes: RouteEntry[] = [
    ...basicRoutes,
    {
      path: '/_error',
      filePath: '_error.tsx',
      type: 'special',
      special: 'error',
      varName: 'Special_error_root',
    },
  ];
  const code = renderEntry(buildEntryDescriptor(routes, { ssg: true }));

  expect(code).toContain('import * as $Special_error_root from "/app/routes/_error.tsx"');
  expect(code).toContain('const __errorBoundaries = [');
  expect(code).toContain('{ scope: "/", module: $Special_error_root }');
  expect(code).toContain('function __resolveErrorBoundary(routePath, failedLayoutScope)');
  expect(code).toContain('function __errorLayoutAllowed(layoutScope, failedLayoutScope)');
  expect(code).toContain(
    'const __errorBoundary = __resolveErrorBoundary(routePath, __failedLayoutScope);',
  );
  expect(code).toContain('const __boundaryPage = __pageDefinition(__errorBoundary.module);');
  expect(code).toContain('__renderFunctionPageAwaited(__boundaryPage, { status: 500, error })');
  expect(code).toContain(
    "console.error('[openElement] Error boundary failed for ' + routePath + ':', errorBoundaryFailure);",
  );
  expect(code).toContain(
    'return { html: errorHtml, status: 500, errors: [renderError], componentCount: errorComponentCount, renderTimeMs };',
  );
  // A failure after the boundary block still reaches the built-in 500 page.
  expect(code).toContain(
    "console.error('[openElement] renderRoute failed for ' + routePath + ':', error);",
  );
  expect(code).toContain('__statusHtml("500 Internal Server Error", detail)');
});

test('renderEntry: complex scenario with all features', () => {
  const code = renderEntry(
    buildEntryDescriptor(withSpecialRoutes, {
      routesDir: 'app/routes',
      islandsDir: 'app/components',
      middleware: {
        corsOrigin: 'https://example.com',
        csp: { policy: "default-src 'self'", nonce: true },
        securityHeaders: true,
      },
      islandTagNames: ['code-block', 'counter-island'],
      packageManifests: [
        {
          schemaVersion: '1.0.0',
          packageName: '@acme/components',
          version: '0.17.0',
          declarations: [
            {
              tagName: 'open-layout',
              className: 'OpenLayout',
              openElement: { module: '@acme/components/open-layout', hydrate: 'load' },
            },
          ],
        },
      ],
      html: { lang: 'zh-CN', title: 'openElement' },
      headExtras: '<link rel="stylesheet" href="/styles.css" />',
      upgradeStrategy: 'idle' as const,
    }),
  );

  // All features present
  expect(code).toContain('Content-Security-Policy');
  expect(code).toContain('__cspCreateNonce()');
  expect(code).toContain('"https://example.com"');
  expect(code).toContain('_renderer');
  expect(code).toContain('open-layout');
  expect(code).toContain('lang: "zh-CN"');
  expect(code).toContain('openElement');
  expect(code).toContain('/styles.css');
  // No process.env
  const codeLines = code.split('\n').filter((l) => !l.trimStart().startsWith('//'));
  expect(codeLines.some((l) => l.includes('process.env'))).toBeFalsy();
});

test('renderEntry: action POST wiring follows the ADR-0120 protocol', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  // The protocol runner is the imported runtime module, bound once.
  expect(code).toContain(
    "import { runActionProtocol as __runActionProtocol } from '@openelement/router/internal/server-runtime'",
  );
  expect(code.includes('async function __runActionProtocol')).toBeFalsy();

  // The action runs before the loader (revalidation invariant): a mutation
  // never renders stale loader data.
  const actionIndex = code.indexOf('const __actionExecution = await __runActionProtocol(');
  const loaderIndex = code.indexOf('const __data =', actionIndex);
  expect(actionIndex > 0, 'action execution must be emitted').toEqual(true);
  expect(loaderIndex > actionIndex, 'loader must run after the action on POST').toEqual(true);

  // The POST handler composes the default body-limit middleware ahead of the
  // handler through the Hono↔WinterCG bridge; the limit value is the
  // canonical MAX_ACTION_BODY_BYTES policy constant (#568, S1c) — since
  // #1470 block e the factory imports it from the kernel-free /authoring
  // leaf and binds the middleware itself, so the entry carries neither the
  // serialized number nor the binding line (only the destructured middleware).
  expect(code).toContain(
    '__pageHandlers["/"].POST = [__actionBodyLimit, async (request, __route) => {',
  );
  expect(code.includes('__maxActionBodyBytes')).toBeFalsy();
  expect(code.includes('createActionBodyLimit')).toBeFalsy();
  expect(code).toContain('actionBodyLimit: __actionBodyLimit,');
  // The Vary negotiation header rides the shared wire constant, never a
  // literal (#743).
  expect(code).toContain(
    "import { ACTION_FETCH_HEADER as __actionFetchHeader } from '@openelement/router/internal/server-runtime'",
  );
  expect(code).toContain("c.header('Vary', __actionFetchHeader);");
  // The 422 re-render renders at the author's fail() status.
  expect(code).toContain(', __actionStatus)');
});

test('renderEntry: ADR-0121 hardening wiring is present in the action codegen', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  // The CSRF floor, the own-key named-action gate, the PRG target stripping,
  // and the problem+json error bodies are behavior of the imported module
  // (server-runtime-action-runtime.test.ts). The entry-level pins are the
  // response-negotiation wiring and the middleware registration.
  expect(code).toContain("c.header('Cache-Control', 'no-store');");
  // #550: request-time responses are never cacheable; POST is negotiated.
  expect(code).toContain("c.header('Vary', __actionFetchHeader);");
  // #943: successful GET pages relax to private,no-cache (bfcache/scroll
  // restoration); the no-store baseline above still guards every other kind.
  expect(code).toContain('documentResponse: __documentResponse,');
  // #572: non-GET/POST methods on page routes are a defined 405.
  expect(code).toContain('const __routeRecords = [');
  expect(code).toContain(
    'app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed, csrfForRoute:',
  );
  // The Hono↔WinterCG bridge is the factory's own bridge, destructured once
  // (ADR-0160 rule a, #1470 block e — the bridge creation moved into
  // createGeneratedApp; the 405 responder is the factory-bound dispatch
  // module).
  expect(code).toContain('methodNotAllowed: __methodNotAllowed,');
  expect(code).toContain('const { requestScope: __requestScope } = __app;');
  expect(code.includes('const __honoContexts = new WeakMap();')).toBeFalsy();
  expect(code.includes('createHonoBridge')).toBeFalsy();
});

test('renderEntry: the action error/redirect channels are imported runtime calls', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  // ADR-0121: the 303 redirect coercion (fetch ActionResult shape included)
  // and the RFC 9457 500 mapping (#863, #558) are the imported module; the
  // catch block keeps only the call sites. The `import.meta.env.PROD`
  // argument stays emitted at the call site so the bundler define keeps
  // owning the production flag.
  expect(code).toContain(
    "import { actionRedirectResponse as __actionRedirectResponse } from '@openelement/router/internal/server-runtime'",
  );
  expect(code).toContain(
    "import { actionErrorResponse as __actionErrorResponse } from '@openelement/router/internal/server-runtime'",
  );
  expect(code).toContain(
    'return __actionRedirectResponse(c, __redirect.location, __actionState.isFetch);',
  );
  expect(code).toContain('return __actionErrorResponse(c, "/", err, import.meta.env.PROD);');
  expect(code.includes("title: 'Internal Server Error'")).toBeFalsy();
});

test('renderEntry: GET and post-action loader redirect Responses use the shared safe-Location check', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  expect(code).toContain(
    "import { readOpenElementRedirect as __readOpenElementRedirect, readOpenElementRedirectResponse as __readOpenElementRedirectResponse } from '@openelement/router/internal/server-runtime';",
  );
  // GET loader: one snapshot read validates and supplies the rebuilt response;
  // a 3xx with an invalid target still fails closed.
  expect(code).toContain('const __loaderRedirect = __readOpenElementRedirectResponse(__data);');
  expect(code).toContain('if (__loaderRedirect.kind === "redirect") {');
  expect(code).toContain(
    'if (__loaderRedirect.kind === "invalid-redirect") throw new Error("GET loader redirect Response must carry a safe Location header',
  );
  // Thrown 3xx Response uses the same snapshot instead of a leading-slash regex.
  expect(code).toContain('const __thrownRedirect = __readOpenElementRedirectResponse(err);');
  expect(code.includes('!/^[\\\\/]{2}/.test(err.headers.get("Location"))')).toBeFalsy();
  expect(code).toContain(
    'return __actionRedirectResponse(c, __thrownRedirect.redirect.location, __actionState.isFetch);',
  );
  // The POST action's post-action loader redirect is validated too (native
  // channel only; the fetch channel answers before the loader runs).
  expect(code).toContain(
    'if (__loaderRedirect.kind === "invalid-redirect") throw new Error("loader redirect Response must carry a safe Location header");',
  );
  // Generated code never imports or re-reads the old string-only helper.
  expect(code.includes('__redirectLocationFromResponse')).toBeFalsy();
});

test('renderEntry: the action protocol wiring is emitted once for many routes (#1098)', () => {
  const routes: RouteEntry[] = Array.from({ length: 30 }, (_, index) => ({
    path: `/page-${index}`,
    filePath: `page-${index}.ts`,
    type: 'page',
    varName: `page${index}`,
  }));
  const code = renderEntry(buildEntryDescriptor(routes));
  expect(code.match(/import { runActionProtocol as __runActionProtocol }/g)?.length).toEqual(1);
  expect(code.match(/actionBodyLimit: __actionBodyLimit,/g)?.length).toEqual(1);
  expect(code.match(/await __runActionProtocol\(/g)?.length).toEqual(routes.length);
});

test('renderEntry: private,no-cache is emitted only after a successful render (#943 amendment)', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  const renderIndex = code.indexOf('__renderLayout(__content,');
  const success = 'return __documentResponse(c, content, documentStreamParts({';
  expect(renderIndex).toBeGreaterThan(0);
  expect(code.indexOf(success)).toBeGreaterThan(renderIndex);
  expect(code.indexOf(success)).toBeLessThan(code.indexOf('} catch (err)', renderIndex));
  expect(code).not.toContain("c.header('Cache-Control', 'private, no-cache');");
});

test('renderEntry: client script selection follows the wrapped 404 and error content (#1067)', () => {
  const routes: RouteEntry[] = [
    ...basicRoutes,
    { path: '/404', filePath: '404.ts', type: 'page', varName: 'page404' },
    {
      path: '/_error',
      filePath: '_error.tsx',
      type: 'special',
      special: 'error',
      varName: 'Special_error_root',
    },
  ];
  const code = renderEntry(buildEntryDescriptor(routes, {}));

  expect(code).toContain(
    'return __documentResponse(c, __statusHtml("404 Not Found", err.message || "Not Found"), documentStreamParts({',
  );
  expect(code).toContain('return __documentResponse(c, errorContent, documentStreamParts({');
  const notFoundBody = code.slice(code.indexOf('app.notFound('));
  expect(notFoundBody).toContain('return __documentResponse(c, content, documentStreamParts({');
  expect(notFoundBody).toContain(
    'return __documentResponse(c, __statusHtml("404 Not Found", "Not Found"), documentStreamParts({',
  );
  expect(code.includes('__withDevClientScript')).toEqual(false);
  expect(code).toContain('...__clientDocumentResources(content),');
  expect(code).toContain('...__clientDocumentResources(errorContent),');
  expect(notFoundBody).toContain('...__clientDocumentResources(content),');
  expect(code).not.toContain('...__clientDocumentResources(),');
});

test('renderEntry: hasAction codegen covers named `actions` exports (#539)', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  // The routeInfo hasAction flag must be true for a route exporting ONLY a
  // named `actions` map — otherwise the prerender hard rule is bypassable.
  expect(code).toContain('hasAction: (typeof');
  expect(code).toContain('.actions === "object" &&');
});

test('renderEntry: GET catch keeps the author redirect status while POST coerces to 303', () => {
  const desc = buildEntryDescriptor(basicRoutes, {});
  const code = renderEntry(desc);

  // The GET handler keeps the author's status; the POST handler delegates to
  // the imported 303-coercion helper (ADR-0121; behavior covered by
  // server-runtime-action-runtime.test.ts and the request-time-parity oracle).
  expect(code).toContain('return c.redirect(__redirect.location, __redirect.status)');
  expect(code).toContain(
    'return __actionRedirectResponse(c, __redirect.location, __actionState.isFetch);',
  );
});

test('renderEntry: middleware.use composes imported module defaults at the handler boundary (#858)', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      use: ['./app/middleware/outer.ts', './app/middleware/inner.ts'],
    },
  });
  const code = renderEntry(desc);

  // Module contract: each middleware module is imported and its default
  // export handed to the factory — order preserved (use[0] outermost), no
  // source inlining. The onion composition itself is the typed factory
  // (#1470 block e): the entry no longer imports composeFetchMiddleware.
  expect(code).toContain('import * as __mw_0 from "/app/middleware/outer.ts"');
  expect(code).toContain('import * as __mw_1 from "/app/middleware/inner.ts"');
  expect(code).toContain('fetchMiddleware: [');
  expect(code).toContain('__mw_0.default,');
  expect(code).toContain('__mw_1.default,');
  expect(code.includes('composeFetchMiddleware')).toBeFalsy();
  // The composed handler is the factory result under the same export name.
  expect(code).toContain('export const openElementHandler = __app.handler;');
  expect(code).not.toContain('openElementDevFetch');
  expect(code).toContain('export default app');
});

test('renderEntry: middleware.corsOriginModule is imported and referenced, never inlined', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: { corsOriginModule: './app/cors-origin.ts' },
  });
  const code = renderEntry(desc);

  expect(code).toContain('import * as __cors_origin_module from "/app/cors-origin.ts";');
  expect(code).toContain("app.use('*', __cors({ origin: __cors_origin_module.default,");
});

test('renderEntry: no middleware.use keeps the single composed handler export', () => {
  const desc = buildEntryDescriptor(basicRoutes);
  const code = renderEntry(desc);

  // The handler export exists in both shapes since #1470 block e — without
  // middleware.use the factory composes nothing around app.fetch, and no
  // dev-server export is emitted.
  expect(code.includes('composeFetchMiddleware')).toBeFalsy();
  expect(code.includes('openElementDevFetch')).toBeFalsy();
  expect(code).toContain('export const openElementHandler = __app.handler;');
});

test('renderEntry: corsOrigin warning is emitted once per process (#925)', () => {
  resetWarnOnceForTests();
  const desc = buildEntryDescriptor(basicRoutes);
  const calls: string[] = [];
  const originalWarn = console.warn;
  console.warn = (msg: string) => calls.push(String(msg));
  try {
    renderEntry(desc);
    renderEntry(desc);
  } finally {
    console.warn = originalWarn;
  }
  const warnings = calls.filter((c) => c.includes('middleware.corsOrigin is not configured'));
  expect(
    warnings.length,
    'configResolved + buildStart both render the entry; warning must dedupe',
  ).toEqual(1);
});

test('renderEntry: island client script is descriptor-driven (dev URL + request-time setter)', () => {
  const code = renderEntry(
    buildEntryDescriptor(basicRoutes, {
      islandTagNames: ['live-counter'],
      islandFiles: ['live-counter.ts'],
    }),
  );

  // One render-time seam: the dev URL (compile-time constant) is computed in
  // the entry and handed to the factory; the request-time src the generated
  // dist/server/index.js hands in reaches the same seam. wrapInDocument
  // serializes the tag — the only place a CSP nonce is attached. (#1470
  // block e: the setter/descriptor machinery moved into createGeneratedApp;
  // the entry re-exports the setter and binds the descriptor list.)
  expect(code).toContain(
    "devClientScriptSrc: import.meta.env.DEV && true ? import.meta.env.BASE_URL + 'client/islands/client.js' : null,",
  );
  expect(code).toContain(
    'export const __setRequestTimeClientScript = __app.setRequestTimeClientScript;',
  );
  expect(code).toContain('clientDocumentResources: __clientDocumentResources,');
  // No HTML string-splicing survives in the generated entry.
  expect(code.includes('insertBeforeBodyClose')).toEqual(false);
  expect(code.includes('__withDevClientScript')).toEqual(false);
});

test('renderEntry: no islands and no enhanced forms yields no dev client script', () => {
  const code = renderEntry(buildEntryDescriptor(basicRoutes));
  expect(code).toContain(
    "devClientScriptSrc: import.meta.env.DEV && false ? import.meta.env.BASE_URL + 'client/islands/client.js' : null,",
  );
});

test('renderEntry: /404 page route emits the styled notFound fallback (#923)', () => {
  const routes: RouteEntry[] = [
    { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
    { path: '/404', filePath: '404.tsx', type: 'page', varName: 'page404' },
  ];
  const code = renderEntry(buildEntryDescriptor(routes));
  expect(code).toContain('app.notFound(async (request) => {');
  expect(code).toContain('// Styled 404 (#923)');
  expect(code).toContain('page404.loader === "function"');
  expect(code).toContain('__renderLayout(__content, c.req.path || "/404",');
  // Fallback renders with a forced 404 status and degrades to the plain
  // status page on failure — never a 500 from the fallback itself.
  expect(code).toContain('__documentResponse(c, content, documentStreamParts({');
  expect(code).toContain('}), 404)');
  expect(code).toContain('__statusHtml("404 Not Found", "Not Found")');
});

test('renderEntry: no /404 route keeps the bare 404 fallback (#923)', () => {
  const code = renderEntry(buildEntryDescriptor(basicRoutes));
  expect(code.includes('app.notFound(')).toBeFalsy();
});
