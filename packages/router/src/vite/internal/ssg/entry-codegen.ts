/**
 * entry-codegen.ts - Entry code string generation
 *
 * The codegen axis of the entry-* family (#901): shared code-generation
 * helpers used by entry-orchestrator.ts and entry-render-ssg.ts. Each
 * function generates a fragment of the virtual server entry. Client entry
 * emission lives in entry-client-codegen.ts. The page-render runtime is
 * imported from @openelement/router/internal/server-runtime; the
 * descriptor data model lives in protocol/ssg.ts and is constructed by
 * entry-descriptor.ts. The per-route handlers are WinterCG route handlers
 * over the composition layer's request scope (#1560): the emitted chain
 * element receives `(request, route)` and binds `c` to the request scope.
 */

import { escapeHtml } from '@openelement/protocol/framework';
import type { ErrorBoundaryDecl, PageRouteDecl, RendererDecl } from '@openelement/protocol/ssg';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import {
  documentResolutionSetupLines,
  documentWrapOptionsLines,
  pageDefinitionExpr,
  pageRenderLines,
  pageRenderShapeOf,
  pageRouteTagExpr,
  rendererScopeMatches,
  requestLoadContextLines,
  requestTimePageContextLines,
  routeMetaExpr,
  type RouteDocumentStyleLinks,
} from './entry-route-helpers.ts';
import { renderActionProtocol } from './entry-action-runtime.ts';

interface RouteHandlerDocConfig {
  title: string;
  lang: string;
  headExtras: string;
  allowHeadExtrasScripts: boolean;
  headExtrasMayInjectIslands?: boolean;
}

/**
 * Quote a static HTML fragment as a single-quoted JavaScript string for the
 * emitted entry. Unlike a JSON literal this keeps the markup readable in the
 * generated source, while still escaping every character that could end or
 * break the JS string (the only dynamic part, the HTML-escaped lang, is
 * escaped by escapeHtml() before it reaches here).
 */
function quoteGeneratedHtmlLiteral(html: string): string {
  let quoted = "'";
  for (let index = 0; index < html.length; index += 1) {
    const char = html[index]!;
    const code = html.charCodeAt(index);
    if (char === '\\') quoted += '\\\\';
    else if (char === "'") quoted += "\\'";
    else if (char === '\n') quoted += '\\n';
    else if (char === '\r') quoted += '\\r';
    else if (char === '\t') quoted += '\\t';
    else if (code === 0x2028) quoted += '\\u2028';
    else if (code === 0x2029) quoted += '\\u2029';
    else if (code <= 0x1f) quoted += '\\x' + code.toString(16).padStart(2, '0');
    else quoted += char;
  }
  return `${quoted}'`;
}

/**
 * Inline statements (the generated entry declares no runtime helper
 * function bodies — the generated-entry gate test pins the allowlist)
 * binding `__routeHeadExtras` — the site-level
 * headExtras expression with every `og:` meta tag the route's RESOLVED
 * document owns removed, so the page's own `__doc.meta` tag is the only
 * emission of that property (per-property og dedup; the site default for a
 * declared property is dropped, undeclared properties keep it).
 *
 * The property-set derivation and the tag match mirror
 * `filterHeadExtrasForRoute` (app-config.ts) — this build module is not
 * importable by the generated runtime, so the generated entry carries the
 * statement mirror (the rendererScopeMatches ↔ `__matchingRenderers`
 * keep-in-sync pattern; both faces executed against one corpus by
 * `__tests__/entry-og-dedup.test.ts`).
 *
 * Must be emitted AFTER the `const __doc = …` resolution of the SAME block
 * (it reads `__doc.meta`); sites that serialize no route meta (status-page
 * wraps) keep the raw expression — suppressing there would orphan the head
 * of its og block without emitting the route's replacement.
 */
export function routeHeadExtrasStatements(headExtrasExpr: string, indent: string): string[] {
  return [
    `${indent}const __routeOgOwned = new Set(((__doc.meta) || []).filter((entry) => entry && typeof entry === "object" && typeof entry.property === "string" && entry.property.startsWith("og:")).map((entry) => entry.property));`,
    `${indent}const __routeHeadExtras = __routeOgOwned.size === 0 ? ${headExtrasExpr} : String(${headExtrasExpr}).replace(/(?:\\n[ \\t]*)?<meta property="(og:[^"]*)"[^>]*>/g, (tag, property) => __routeOgOwned.has(property) ? "" : tag);`,
  ];
}

/** Compile-time CSRF policy for page actions (`openElement({ csrf })`). */
export type RouteCsrfConfig = false | { readonly allowedOrigins?: readonly string[] };

/** Extra per-entry route handler options (CSRF policy, route middleware chain). */
export interface RouteHandlerRouteOptions {
  csrf?: RouteCsrfConfig;
  /** True when `app/middleware.ts` global middleware is imported as `__globalMiddleware`. */
  hasGlobalMiddleware?: boolean;
  /** Outer-to-inner matching `_layout` namespaces (`$Special_...` variable names). */
  layoutMiddlewareVars?: readonly string[];
  /** True when this page's module namespace (`route.varName`) may export `middleware`. */
  hasPageMiddleware?: boolean;
  /** Matching `_error.tsx` boundaries for this route, deepest scope first. */
  errorBoundaries?: readonly ErrorBoundaryDecl[];
}

interface RenderRouteHandlerOptions extends RouteHandlerRouteOptions {
  method: 'get' | 'post';
  route: PageRouteDecl;
  renderers: RendererDecl[];
  docConfig: RouteHandlerDocConfig;
  isSSG: boolean;
  /** Build-only route → document stylesheet facts (task12); empty keeps bytes. */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}

/** Shared codegen state threaded through the route-handler emit helpers (#847). */
export interface RouteHandlerEmitContext {
  isAction: boolean;
  route: PageRouteDecl;
  matchingRenderers: RendererDecl[];
  /** Route-matching `_error.tsx` boundaries, deepest scope first. */
  errorBoundaries: readonly ErrorBoundaryDecl[];
  docConfig: RouteHandlerDocConfig;
  pathLiteral: string;
  tagNameExpr: string;
  pageDefExpr: string;
  routeMeta: string;
  routeContext: string;
  headExtrasExpr: string;
  headExtrasMayInjectIslands: boolean;
  /** True when this route has a build-only document stylesheet seed (task12). */
  routeStyleLinksSeed: boolean;
  csrf?: RouteCsrfConfig;
  hasGlobalMiddleware: boolean;
  layoutMiddlewareVars: readonly string[];
  hasPageMiddleware: boolean;
}

function hasRouteMiddleware(ctx: RouteHandlerEmitContext): boolean {
  return ctx.hasGlobalMiddleware || ctx.layoutMiddlewareVars.length > 0 || ctx.hasPageMiddleware;
}

/** Runtime predicate: the page renders at request time (`render = 'dynamic'`). */
function routeIsDynamicExpression(routeVarName: string): string {
  return `(${routeVarName}.render || __pageDefinition(${routeVarName}).renderIntent?.mode || "static") === "dynamic"`;
}

/** Route middleware list expression: global -> outer-to-inner layout -> page. */
export function routeMiddlewareListExpression(ctx: {
  hasGlobalMiddleware: boolean;
  layoutMiddlewareVars: readonly string[];
  hasPageMiddleware: boolean;
  routeVarName: string;
}): string {
  const parts: string[] = [];
  if (ctx.hasGlobalMiddleware) {
    parts.push(
      '...(Array.isArray(__globalMiddleware.default) ? __globalMiddleware.default : __globalMiddleware.default ? [__globalMiddleware.default] : [])',
    );
  }
  for (const varName of ctx.layoutMiddlewareVars) {
    parts.push(
      // D4: layout middleware is request-time only. A static page's handler
      // (including its build-time prerender) must not run it; the page-level
      // static+middleware combination is already rejected by OE-ROUTE-009.
      `...((${routeIsDynamicExpression(ctx.routeVarName)}) ? [...(Array.isArray(${varName}.middleware) ? ${varName}.middleware : ${varName}.middleware ? [${varName}.middleware] : [])] : [])`,
    );
  }
  if (ctx.hasPageMiddleware) {
    parts.push(
      `...(Array.isArray(${ctx.routeVarName}.middleware) ? ${ctx.routeVarName}.middleware : ${ctx.routeVarName}.middleware ? [${ctx.routeVarName}.middleware] : [])`,
    );
  }
  return `[${parts.join(', ')}].filter((fn) => typeof fn === "function")`;
}

/**
 * Emit the handler opener: route registration, per-request declarations,
 * cache headers, load context, and (GET only) the loader call.
 */
function renderRouteHandlerPreamble(lines: string[], ctx: RouteHandlerEmitContext): void {
  const { isAction, route, pathLiteral, tagNameExpr, pageDefExpr, routeMeta, routeContext } = ctx;

  lines.push(`// ${isAction ? 'Action POST' : 'Page'}: ${route.path} (${route.filePath})`);
  if (!isAction) {
    lines.push('// GET handler - renders the page with loader data');
  }
  if (isAction) {
    // The default body-limit handler is the imported runtime module bound
    // to the serialized MAX_ACTION_BODY_BYTES policy constant (#568, #1470
    // block c); larger uploads belong on API routes with explicit limits.
    // It is already the WinterCG route-chain shape (#1560).
    lines.push(
      `__pageHandlers[${pathLiteral}].POST = [__actionBodyLimit, async (request, __route) => {`,
    );
  } else {
    lines.push(`__pageHandlers[${pathLiteral}].GET = [async (request, __route) => {`);
  }
  lines.push(`  const c = __requestScope(request);`);
  // One mutable response-header channel per request, shared by the
  // loader and the action (the spread into the action context carries the
  // reference); the request-scope channel carries the framework-set
  // headers (c.header) into every response the scope builds. The handler
  // body is wrapped in an IIFE so EVERY exit —
  // success, re-render, redirect, rejection, error fallback — merges the
  // channel via __mergeChannelHeaders.
  lines.push(`  const __responseHeaders = new Headers();`);
  lines.push(`  return __mergeChannelHeaders(await (async () => {`);
  lines.push(`  let __tag = ${tagNameExpr}`);
  lines.push(`  let __page = ${pageDefExpr}`);
  lines.push(`  let __params = {}`);
  lines.push(`  let __routeMetaValue = ${routeMeta}`);
  lines.push(`  const __routeContext = ${routeContext}`);
  // Request-time responses are never cacheable;
  // the POST endpoint is negotiated by the framework action header.
  lines.push(`  c.header('Cache-Control', 'no-store');`);
  if (isAction) {
    lines.push(`  c.header('Vary', __actionFetchHeader);`);
  }
  if (isAction) {
    // Declared outside try so the catch can branch on the fetch path without
    // hitting a TDZ error when the action block never ran.
    lines.push(`  const __actionState = { isFetch: false };`);
  }
  if (ctx.errorBoundaries.length > 0) {
    // Layout attribution for the nearest `_error.tsx`: the success path records
    // which `_layout.tsx` scope is currently wrapping, so a thrown layout is
    // handed to a boundary strictly above it (root layout -> built-in 500).
    lines.push(`  let __failedLayoutScope;`);
  }
  lines.push(`  try {`);
  // The WinterCG route middleware resolved the winner; the bound request
  // scope owns request/response mechanics inside the handler body.
  lines.push(`    __params = __route.params`);
  if (hasRouteMiddleware(ctx)) {
    const listExpr = routeMiddlewareListExpression({
      hasGlobalMiddleware: ctx.hasGlobalMiddleware,
      layoutMiddlewareVars: ctx.layoutMiddlewareVars,
      hasPageMiddleware: ctx.hasPageMiddleware,
      routeVarName: route.varName,
    });
    lines.push(`    return await __composeRouteMiddleware(${listExpr}, async () => {`);
  }
  requestLoadContextLines(lines, '    ');
  if (!isAction) {
    lines.push(
      `    const __data = typeof ${route.varName}.loader === "function" ? await ${route.varName}.loader(__loadContext) : undefined`,
    );
    // `return redirect(...)` (or a raw 3xx Response) from a GET loader: one
    // snapshot read validates the Location/status and supplies the rebuilt
    // response, so a stateful Response subclass cannot pass validation with
    // one value and emit another. A 3xx with an invalid target still fails
    // closed into the catch path.
    lines.push(`    if (__data instanceof Response) {`);
    lines.push(`      const __loaderRedirect = __readOpenElementRedirectResponse(__data);`);
    lines.push(`      if (__loaderRedirect.kind === "redirect") {`);
    lines.push(
      `        return new Response(__loaderRedirect.redirect.body, { status: __loaderRedirect.redirect.status, statusText: __loaderRedirect.redirect.statusText, headers: __loaderRedirect.redirect.headers });`,
    );
    lines.push(`      }`);
    lines.push(
      `      if (__loaderRedirect.kind === "invalid-redirect") throw new Error("GET loader redirect Response must carry a safe Location header (root-relative path or absolute http(s) URL)");`,
    );
    lines.push(`    }`);
  }
}

/**
 * The content declaration of one route render, emitted by the ONE shared page
 * render helper: a server function page (alpha15) renders through the typed
 * renderFunctionPage seam — the compiled constructor function IS the render,
 * and the seam fails closed on a malformed descriptor and on props carrying
 * the compiler-owned `children` channel; a compiled page renders its
 * registered host element through __ssr. Both feed the same
 * renderer/layout/document wraps.
 */
function routeRenderStatementLines(
  ctx: RouteHandlerEmitContext,
  propsExpr: string,
  indent: string,
): string[] {
  const shape = pageRenderShapeOf(ctx.route);
  return pageRenderLines({
    indent,
    binding: 'let',
    name: '__content',
    pageExpr: '__page',
    tagExpr: '__tag',
    propsExpr,
    routeExpr: ctx.pathLiteral,
    shape,
    generatedElementPage: shape.generatedElementPage,
  });
}

/** Emissions shared by the success path and the error-boundary channel. */
function renderRouteContentLines(
  lines: string[],
  ctx: RouteHandlerEmitContext,
  propsExpr: string,
  indent: string,
): void {
  const { matchingRenderers, pathLiteral } = ctx;
  // The page renders as its own compiled host element via __ssr; the page
  // descriptor's props projector maps request-scoped data onto the compiled
  // properties. Renderer modules (_renderer.ts) wrap the rendered HTML string.
  lines.push(...routeRenderStatementLines(ctx, propsExpr, indent));
  if (matchingRenderers.length > 0) {
    lines.push(`${indent}// Renderer tree wrapping (outer -> inner)`);
    for (const renderer of matchingRenderers) {
      if (ctx.errorBoundaries.length > 0) {
        lines.push(
          `${indent}__failedLayoutScope = ${quoteGeneratedJavaScriptValue(renderer.scope)};`,
        );
      }
      lines.push(`${indent}__content = await ${renderer.varName}.default.wrap(__content, c)`);
    }
  }
  if (ctx.errorBoundaries.length > 0) {
    lines.push(`${indent}__failedLayoutScope = "/";`);
  }
  lines.push(
    `${indent}const content = __renderLayout(__content, c.req.path || ${pathLiteral}, { routeMeta: __routeMetaValue, documentStyles: __documentStyles })`,
  );
  if (ctx.errorBoundaries.length > 0) {
    // The render completed: clear the layout-failure attribution so a
    // middleware throw AFTER next() resolves to the nearest `_error.tsx`
    // boundary instead of falling through the root-layout (`"/"`) guard.
    lines.push(`${indent}__failedLayoutScope = undefined;`);
  }
}

/**
 * Emit the nearest `_error.tsx` boundary re-render for a non-redirect,
 * non-notFound failure (and the native-form action failure; the fetch JSON
 * channel keeps `__actionErrorResponse` and returns before this block).
 *
 * The boundary page is a compiled server function page and receives
 * `{ status: 500, error }`. Route-matching renderers still wrap it unless the
 * layout itself failed (then only layouts above the failing scope wrap). The
 * response keeps the handler's document wrap, CSP nonce, no-store baseline and
 * merged response-header channel. Any throw from the boundary or its layouts
 * logs and falls through to the existing built-in 500 fallback.
 */
function renderRequestErrorBoundary(lines: string[], ctx: RouteHandlerEmitContext): void {
  if (ctx.errorBoundaries.length === 0) return;
  const { matchingRenderers, docConfig, pathLiteral, headExtrasExpr, routeStyleLinksSeed } = ctx;
  lines.push(
    `    const __errorBoundary = __resolveErrorBoundary(${pathLiteral}, __failedLayoutScope);`,
  );
  lines.push(`    if (__errorBoundary !== undefined) {`);
  lines.push(`      try {`);
  lines.push(`        const __boundaryPage = __pageDefinition(__errorBoundary.module);`);
  lines.push(
    `        const __errorContext = { status: 500, error: err, params: __params, request: c.req.raw, locale: __locales.length > 0 ? __localeFromPath(__locales, c.req.path, __getDefaultLocale()) : undefined, route: __routeContext, meta: __routeMetaValue };`,
  );
  lines.push(
    ...documentResolutionSetupLines(
      '__boundaryPage',
      '__errorContext',
      '        ',
      routeStyleLinksSeed ? pathLiteral : undefined,
    ),
  );
  lines.push(...routeHeadExtrasStatements(headExtrasExpr, '        '));
  lines.push(
    ...pageRenderLines({
      indent: '        ',
      binding: 'let',
      name: '__errorHtml',
      pageExpr: '__boundaryPage',
      tagExpr: '__tag',
      propsExpr: '{ status: 500, error: err }',
      routeExpr: pathLiteral,
      shape: { functionPage: true, generatedElementPage: false },
      generatedElementPage: false,
    }),
  );
  for (const renderer of matchingRenderers) {
    lines.push(
      `        if (__errorLayoutAllowed(${quoteGeneratedJavaScriptValue(
        renderer.scope,
      )}, __failedLayoutScope)) {`,
    );
    lines.push(`          __errorHtml = await ${renderer.varName}.default.wrap(__errorHtml, c);`);
    lines.push(`        }`);
  }
  lines.push(
    `        const errorContent = __renderLayout(__errorHtml, c.req.path || ${pathLiteral}, { routeMeta: __routeMetaValue, documentStyles: __documentStyles })`,
  );
  lines.push(`        __failedLayoutScope = undefined;`);
  lines.push(`        return __documentResponse(c, errorContent, documentStreamParts({`);
  for (const optionLine of documentWrapOptionsLines({
    contentExpr: 'errorContent',
    titleExpr: `__doc.title || ${quoteGeneratedJavaScriptValue(docConfig.title)}`,
    langExpr: `__doc.lang || ${quoteGeneratedJavaScriptValue(docConfig.lang)}`,
    headExtrasExpr: '__routeHeadExtras',
    allowHeadExtrasScripts: docConfig.allowHeadExtrasScripts,
    headExtrasMayInjectIslands:
      docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts,
    cspNonce: true,
  })) {
    lines.push(`          ${optionLine}`);
  }
  lines.push(`        }), 500)`);
  lines.push(`      } catch (__errorBoundaryFailure) {`);
  lines.push(
    `        console.error('[openElement] Error boundary failed for ' + ${pathLiteral} + ':', __errorBoundaryFailure)`,
  );
  lines.push(`      }`);
  lines.push(`    }`);
}

/**
 * Emit the success path (compiled __ssr render, renderer tree, document wrap)
 * and the catch block (redirect, not-found, nearest error boundary, 500).
 */
function renderRouteResponseAndCatch(lines: string[], ctx: RouteHandlerEmitContext): void {
  const { isAction, docConfig, pathLiteral, headExtrasExpr } = ctx;

  // #1326: one request-scoped context object feeds both the props projector
  // and the resolved-Document seam.
  requestTimePageContextLines(lines, {
    dataExpr: '__data',
    actionDataExpr: isAction ? '__actionData' : 'undefined',
    indent: '    ',
    ...(ctx.routeStyleLinksSeed ? { routePathExpr: pathLiteral } : {}),
  });
  // Per-property og dedup: this wrap serializes the route's __doc.meta, so
  // the baked site string drops the og tags the route declares.
  lines.push(...routeHeadExtrasStatements(headExtrasExpr, '    '));

  renderRouteContentLines(lines, ctx, `__pageProps(${ctx.route.varName}, __pageContext)`, '    ');
  lines.push('');
  lines.push('    return __documentResponse(c, content, documentStreamParts({');
  for (const optionLine of documentWrapOptionsLines({
    contentExpr: 'content',
    titleExpr: `__doc.title || ${quoteGeneratedJavaScriptValue(docConfig.title)}`,
    langExpr: `__doc.lang || ${quoteGeneratedJavaScriptValue(docConfig.lang)}`,
    headExtrasExpr: '__routeHeadExtras',
    allowHeadExtrasScripts: docConfig.allowHeadExtrasScripts,
    headExtrasMayInjectIslands:
      docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts,
    cspNonce: true,
  })) {
    lines.push(`      ${optionLine}`);
  }
  lines.push(`    })${isAction ? ', __actionStatus' : ''})`);
  if (hasRouteMiddleware(ctx)) {
    lines.push(`    })(request);`);
  }

  lines.push(`  } catch (err) {`);
  // One validated snapshot read: the location/status handed to the response
  // are the exact values that passed the safe-target/status checks in
  // __readOpenElementRedirect, never a second read of the thrown value.
  lines.push(`    const __redirect = __readOpenElementRedirect(err);`);
  lines.push(`    if (__redirect) {`);
  if (isAction) {
    // In the POST action context every 3xx is
    // coerced to 303 (PRG must be method-safe and non-cacheable); the
    // imported runtime helper answers the fetch channel with the ActionResult
    // redirect shape. GET handlers keep the author's status.
    lines.push(
      `      return __actionRedirectResponse(c, __redirect.location, __actionState.isFetch);`,
    );
  } else {
    lines.push(`      return c.redirect(__redirect.location, __redirect.status)`);
  }
  lines.push(`    }`);
  lines.push(`    if (err instanceof Response) {`);
  lines.push(`      const __thrownRedirect = __readOpenElementRedirectResponse(err);`);
  lines.push(`      if (__thrownRedirect.kind === "redirect") {`);
  if (isAction) {
    lines.push(
      `        return __actionRedirectResponse(c, __thrownRedirect.redirect.location, __actionState.isFetch);`,
    );
  } else {
    lines.push(
      `        return new Response(__thrownRedirect.redirect.body, { status: __thrownRedirect.redirect.status, statusText: __thrownRedirect.redirect.statusText, headers: __thrownRedirect.redirect.headers });`,
    );
  }
  lines.push(`      }`);
  lines.push(`    }`);
  lines.push(`    if (__isOpenElementNotFound(err)) {`);
  lines.push(
    `      return __documentResponse(c, __statusHtml("404 Not Found", err.message || "Not Found"), documentStreamParts({`,
  );
  lines.push(`        title: "404 Not Found",`);
  lines.push(`        lang: ${quoteGeneratedJavaScriptValue(docConfig.lang)},`);
  lines.push(`        headExtras: ${headExtrasExpr},`);
  lines.push(
    `        allowHeadExtrasScripts: ${JSON.stringify(docConfig.allowHeadExtrasScripts)},`,
  );
  lines.push(`        cspNonce: c.get('cspNonce'),`);
  if (docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts) {
    lines.push(`        ...__clientDocumentResources('', ${headExtrasExpr}),`);
  }
  lines.push(`      }), 404)`);
  lines.push(`    }`);

  // The JSON error channel scrubs internals in production,
  // matching the HTML channel. Fetch callers get RFC 9457 problem+json
  // (#863), never the boundary page; the imported runtime helper owns the
  // mapping and the diagnostic.
  if (isAction) {
    lines.push(`    if (__actionState.isFetch) {`);
    lines.push(`      return __actionErrorResponse(c, ${pathLiteral}, err, import.meta.env.PROD);`);
    lines.push(`    }`);
  }
  // GET and native-form POST share the nearest `_error.tsx` boundary channel
  // (status 500, layout/renderers still wrapping, built-in 500 on boundary
  // failure). The fetch JSON action channel returned above.
  renderRequestErrorBoundary(lines, ctx);

  const failureLabel = isAction ? 'Action POST failed' : 'Route render failed';
  lines.push(`    console.error('[openElement] ${failureLabel} for ' + ${pathLiteral} + ':', err)`);
  const safeLang = escapeHtml(docConfig.lang);
  const errorDocumentHead =
    '<!DOCTYPE html><html lang="' +
    safeLang +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>500 Internal Server Error</title></head><body>';
  const prodErrorDocument =
    errorDocumentHead + '<main><h1>500 Internal Server Error</h1></main></body></html>';
  const devErrorDocumentOpen = errorDocumentHead + '<main><h1>500</h1><pre>';
  const devErrorDocumentClose = '</pre></main></body></html>';
  lines.push(`    if (import.meta.env.PROD) {`);
  lines.push(`      return c.html(${quoteGeneratedHtmlLiteral(prodErrorDocument)}, 500)`);
  lines.push(`    } else {`);
  lines.push(`      const safeErr = escapeHtml(String(err.stack || err))`);
  lines.push(
    `      return c.html(${quoteGeneratedHtmlLiteral(devErrorDocumentOpen)} + safeErr + ${quoteGeneratedHtmlLiteral(devErrorDocumentClose)}, 500)`,
  );
  lines.push(`    }`);
  lines.push(`  }`);
  // close the handler-body IIFE and merge the response-header
  // channel into whatever response the body produced.
  lines.push(`  })(), __responseHeaders);`);
  lines.push(`}];`);
  lines.push('');
}

/** Generate a WinterCG route handler for a page route (GET) or its action (POST). */
export function renderRouteHandler(
  lines: string[],
  {
    method,
    route,
    renderers,
    docConfig,
    isSSG,
    routeDocumentStyleLinks,
    csrf,
    hasGlobalMiddleware = false,
    layoutMiddlewareVars = [],
    hasPageMiddleware = false,
    errorBoundaries = [],
  }: RenderRouteHandlerOptions,
): void {
  const matchingRenderers = renderers.filter((r) => rendererScopeMatches(route.path, r.scope));
  const matchingErrorBoundaries = errorBoundaries.filter((boundary) =>
    rendererScopeMatches(route.path, boundary.scope),
  );
  const ctx: RouteHandlerEmitContext = {
    isAction: method === 'post',
    route,
    matchingRenderers,
    errorBoundaries: matchingErrorBoundaries,
    docConfig,
    pathLiteral: quoteGeneratedJavaScriptValue(route.path),
    // C08 (2026-11-24): the tag binding is a build fact for every page kind.
    tagNameExpr: pageRouteTagExpr(route.varName, route.tagName),
    routeStyleLinksSeed:
      routeDocumentStyleLinks !== undefined && routeDocumentStyleLinks[route.path] !== undefined,
    pageDefExpr: pageDefinitionExpr(route.varName),
    routeMeta: routeMetaExpr(route.varName),
    routeContext: `{ path: ${quoteGeneratedJavaScriptValue(route.path)}, filePath: ${quoteGeneratedJavaScriptValue(
      route.filePath,
    )} }`,
    headExtrasExpr: isSSG ? '__headExtras' : quoteGeneratedJavaScriptValue(docConfig.headExtras),
    headExtrasMayInjectIslands:
      docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts,
    ...(csrf === undefined ? {} : { csrf }),
    hasGlobalMiddleware,
    layoutMiddlewareVars,
    hasPageMiddleware,
  };

  renderRouteHandlerPreamble(lines, ctx);
  if (ctx.isAction) {
    renderActionProtocol(lines, ctx);
  }
  renderRouteResponseAndCatch(lines, ctx);
}

/** Focused entry points used by the entry orchestrator. */
export function renderPageRoute(
  lines: string[],
  route: PageRouteDecl,
  renderers: RendererDecl[],
  docConfig: RouteHandlerDocConfig,
  isSSG: boolean,
  routeDocumentStyleLinks?: RouteDocumentStyleLinks,
  extraOptions?: RouteHandlerRouteOptions,
): void {
  renderRouteHandler(lines, {
    method: 'get',
    route,
    renderers,
    docConfig,
    isSSG,
    ...(routeDocumentStyleLinks === undefined ? {} : { routeDocumentStyleLinks }),
    ...(extraOptions ?? {}),
  });
}

export function renderActionRoute(
  lines: string[],
  route: PageRouteDecl,
  renderers: RendererDecl[],
  docConfig: RouteHandlerDocConfig,
  isSSG: boolean,
  routeDocumentStyleLinks?: RouteDocumentStyleLinks,
  extraOptions?: RouteHandlerRouteOptions,
): void {
  renderRouteHandler(lines, {
    method: 'post',
    route,
    renderers,
    docConfig,
    isSSG,
    ...(routeDocumentStyleLinks === undefined ? {} : { routeDocumentStyleLinks }),
    ...(extraOptions ?? {}),
  });
}
