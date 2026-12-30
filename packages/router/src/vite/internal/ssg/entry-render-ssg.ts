/**
 * entry-render-ssg.ts - SSG entry code generation
 *
 * Generates the SSG-specific sections of the virtual server entry module,
 * including routeInfo, renderRoute, getStaticPaths, and supporting helper
 * functions.
 */

import type { EntryDescriptor } from '@openelement/protocol/ssg';
import { pageKindOf } from './page-classification.ts';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import { routeHeadExtrasStatements } from './entry-codegen.ts';
import {
  documentResolutionSetupLines,
  documentWrapOptionsLines,
  pageRenderLines,
  pageRouteTagExpr,
  readRouteDocumentStyleLinks,
  renderMatchingRenderersFn,
} from './entry-route-helpers.ts';

/**
 * Render the SSG-specific section of the entry code.
 *
 * This includes route metadata, renderRoute, getStaticPaths, and supporting
 * helper functions.
 *
 * Returns an empty string when SSG mode is disabled.
 */
export function renderSsgSection(desc: EntryDescriptor): string {
  if (!desc.isSSG) return '';

  const missingRoute =
    "throw new Error('[openElement] renderRoute: route not found: ' + routePath);";
  // The SSG loader still calls these exports for projects with only file APIs.
  if (desc.pageRoutes.length === 0) {
    return [
      'export const routeInfo = [];',
      `export async function renderRoute(routePath) { ${missingRoute} }`,
      'export async function getStaticPaths(routePath) { return []; }',
    ].join('\n');
  }

  const lines: string[] = [];
  const adapterStaticPaths =
    (
      desc as EntryDescriptor & {
        adapterStaticPaths?: Record<string, readonly Record<string, string>[]>;
      }
    ).adapterStaticPaths ?? {};
  // task12: build-only route → document stylesheet facts. Empty means no seed
  // lines at all, keeping a project without light-root generated styles
  // byte-identical.
  const routeDocumentStyleLinks = readRouteDocumentStyleLinks(desc);
  const hasRouteDocumentStyles = Object.keys(routeDocumentStyleLinks).length > 0;
  const hasErrorBoundaries = (desc.errorBoundaries?.length ?? 0) > 0;

  lines.push('');
  lines.push('// - DSD-first rendering API -');
  lines.push('// build-ssg.ts calls these - never touches customElements directly.');
  lines.push('');

  // --- routeInfo: structured route metadata ---
  lines.push('export const routeInfo = [');
  for (const r of desc.pageRoutes) {
    const tagNameExpr = pageRouteTagExpr(r.varName, r.tagName);
    // M11-1: the build-time page-kind fact. Emitted only for a non-class page,
    // so a class-page-only project's routeInfo stays byte-identical; the
    // renderRoute branches read this fact instead of the page descriptor's
    // runtime `kind`.
    const pageKind = pageKindOf(r);
    const pageKindField =
      pageKind === 'function-page'
        ? `, pageKind: "function-page"`
        : pageKind === 'generated-element-page'
          ? `, pageKind: "generated-element-page"`
          : '';
    lines.push(
      `  { path: ${quoteGeneratedJavaScriptValue(r.path)}, filePath: ${quoteGeneratedJavaScriptValue(
        r.filePath,
      )}, tagName: ${tagNameExpr}, module: ${r.varName}, isDynamic: ${!!r.isDynamic}, paramNames: [${(
        r.paramNames || []
      )
        .map(quoteGeneratedJavaScriptValue)
        .join(
          ', ',
        )}], rendering: (${r.varName}.render || __pageDefinition(${r.varName}).renderIntent?.mode || "static"), hasAction: (typeof ${r.varName}.action === "function" || (typeof ${r.varName}.actions === "object" && ${r.varName}.actions !== null))${pageKindField} },`,
    );
  }
  lines.push('];');
  lines.push('');

  lines.push('function __rendererContext(routePath, params) {');
  lines.push('  return {');
  lines.push('    req: {');
  lines.push('      path: routePath,');
  lines.push('      param: (name) => name ? params[name] : params,');
  lines.push('    },');
  lines.push('    get: () => undefined,');
  lines.push('    set: () => undefined,');
  lines.push('  };');
  lines.push('}');
  lines.push('');

  renderMatchingRenderersFn(lines, desc.renderers);
  lines.push('');

  // --- renderRoute ---
  lines.push('/**');
  lines.push(' * Render a route to structured output with diagnostics.');
  lines.push(' * Returns { html, errors, componentCount, renderTimeMs } on success.');
  lines.push(' * Loader/render failures produce a defined result instead of throwing:');
  lines.push(' * redirect (3xx), not-found (404) or a 500 page with the caught error');
  lines.push(' * collected into errors as a RenderError.');
  lines.push(' */');
  lines.push('export async function renderRoute(routePath, options = {}) {');
  lines.push('  const info = routeInfo.find(r => r.path === routePath);');
  lines.push(`  if (!info) ${missingRoute}`);
  lines.push('  const { params = {}, locale, title, lang, headExtras } = options;');
  lines.push('  const page = __pageDefinition(info.module);');
  lines.push('  const routeMeta = __routeMeta(info.module);');
  // One concrete Request per render: the loader, page/head context and error
  // boundary all read the same request/url/searchParams. The build passes a
  // Request carrying the actual static path (locale + base included); direct
  // callers without one keep the route-path fallback.
  lines.push(
    '  const __request = options.request || new Request(new URL(routePath, "http://localhost"));',
  );
  lines.push('  const __requestUrl = new URL(__request.url);');
  lines.push('  const loadContext = {');
  lines.push('    params,');
  lines.push('    request: __request,');
  lines.push('    url: __requestUrl,');
  lines.push('    searchParams: __requestUrl.searchParams,');
  lines.push('    locale: locale || lang || "en",');
  // At build time there is no per-request response to merge into;
  // the channel exists so loader code can write to it without crashing.
  lines.push('    responseHeaders: new Headers(),');
  lines.push('    env: options.env || {},');
  lines.push('    platform: options.platform,');
  lines.push('    route: { path: routePath, filePath: info.filePath },');
  lines.push('  };');
  lines.push('  const startTime = typeof performance !== "undefined" ? performance.now() : 0;');
  if (hasErrorBoundaries) {
    // Which `_layout.tsx` scope was wrapping when a render threw; a layout
    // failure resolves to an `_error.tsx` boundary strictly above it.
    lines.push('  let __failedLayoutScope;');
  }
  lines.push(
    '  const headExtrasValue = headExtras !== undefined ? headExtras : (typeof __headExtras !== "undefined" ? __headExtras : "");',
  );
  lines.push('  try {');
  lines.push(
    '    const data = typeof info.module.loader === "function" ? await info.module.loader(loadContext) : undefined;',
  );
  lines.push('    if (data instanceof Response) {');
  lines.push('      const __loaderRedirect = __readOpenElementRedirectResponse(data);');
  lines.push('      if (__loaderRedirect.kind === "redirect") {');
  lines.push(
    '        return { html: "", status: __loaderRedirect.redirect.status, redirect: { location: __loaderRedirect.redirect.location, status: __loaderRedirect.redirect.status }, errors: [], componentCount: 0, renderTimeMs: 0 };',
  );
  lines.push('      }');
  lines.push(
    '      if (__loaderRedirect.kind === "invalid-redirect") throw new Error("GET loader redirect Response must carry a safe Location header");',
  );
  lines.push('    }');
  // #1326: one render-scoped context object feeds both the props projector
  // and the resolved-Document seam — the head resolver never sees a second,
  // divergent view of the render.
  lines.push(
    '    const __pageContext = { data, actionData: undefined, params, request: __request, locale, route: loadContext.route, meta: routeMeta };',
  );
  lines.push('    const props = __pageProps(info.module, __pageContext);');
  lines.push(
    ...documentResolutionSetupLines(
      'page',
      '__pageContext',
      '    ',
      hasRouteDocumentStyles ? 'routePath' : undefined,
    ),
  );
  // Per-property og dedup: the wrap below serializes this page's __doc.meta,
  // so the site-level fallback drops the og tags the route declares. Status
  // pages below keep the raw headExtrasValue — they emit no route meta, so
  // filtering there would orphan the head of its og block.
  lines.push(...routeHeadExtrasStatements('headExtrasValue', '    '));
  lines.push('    if (locale) props.locale = locale;');
  // alpha15 server lane: a server function page owns no element class — its
  // render IS the compiled constructor function, and the output flows through
  // the same renderer wraps, layout wrap, and document wrap the compiled path
  // feeds, so the HTTP/DSD contract is byte-for-byte the same shape. The
  // function-page arm is emitted only when such a route exists — the seam
  // import is gated the same way, and an app with no function pages keeps the
  // exact compiled-only render expression. The per-route fork reads the
  // build-time `routeInfo.pageKind` fact (M11-1), not the page descriptor's
  // runtime `kind`.
  const hasFunctionPages = desc.pageRoutes.some((route) => pageKindOf(route) === 'function-page');
  const generatedPageRootChannel = desc.pageRoutes.some(
    (route) => pageKindOf(route) === 'generated-element-page',
  )
    ? 'info.pageKind === "generated-element-page"'
    : false;
  // The ONE render emission (S3-05): the same helper the request-time page
  // handler and the styled 404 use, with the SSG variant's runtime fork over
  // the routeInfo page-kind fact (data at render time, not a build-time
  // shape).
  if (hasFunctionPages) {
    lines.push(
      ...pageRenderLines({
        indent: '    ',
        binding: 'assign',
        name: 'content',
        pageExpr: 'page',
        tagExpr: 'info.tagName',
        propsExpr: 'props',
        routeExpr: 'routePath',
        generatedElementPage: generatedPageRootChannel,
        runtimePageKindExpr: 'info.pageKind',
      }),
    );
  } else {
    lines.push('    let content;');
    lines.push(
      ...pageRenderLines({
        indent: '    ',
        binding: 'assign',
        name: 'content',
        pageExpr: 'page',
        tagExpr: 'info.tagName',
        propsExpr: 'props',
        routeExpr: 'routePath',
        generatedElementPage: generatedPageRootChannel,
      }),
    );
  }
  if (hasErrorBoundaries) {
    lines.push(
      '    for (const { scope: __layoutScope, renderer } of __matchingRendererScopes(routePath)) {',
    );
    lines.push('      __failedLayoutScope = __layoutScope;');
    lines.push(
      '      content = await renderer.wrap(content, __rendererContext(routePath, params));',
    );
    lines.push('    }');
    lines.push('    __failedLayoutScope = "/";');
  } else {
    lines.push('    for (const renderer of __matchingRenderers(routePath)) {');
    lines.push(
      '      content = await renderer.wrap(content, __rendererContext(routePath, params));',
    );
    lines.push('    }');
  }
  lines.push(
    '    content = __renderLayout(content, routePath, { locale, routeMeta, documentStyles: __documentStyles });',
  );
  lines.push(
    '    const renderTimeMs = typeof performance !== "undefined" ? performance.now() - startTime : 0;',
  );
  lines.push(
    '    const componentCount = (content.match(/<template shadowrootmode="open"/g) || []).length;',
  );
  lines.push('    const fullHtml = wrapInDocument(content, {');
  for (const optionLine of documentWrapOptionsLines({
    contentExpr: 'content',
    titleExpr: `title || __doc.title || ${quoteGeneratedJavaScriptValue(desc.document.title)}`,
    langExpr: `lang || __doc.lang || ${quoteGeneratedJavaScriptValue(desc.document.lang)}`,
    headExtrasExpr: '__routeHeadExtras',
    allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
    headExtrasMayInjectIslands:
      desc.document.headExtrasMayInjectIslands ?? desc.document.allowHeadExtrasScripts,
  })) {
    lines.push(`      ${optionLine}`);
  }
  lines.push('    });');
  lines.push('    return {');
  lines.push('      html: fullHtml,');
  lines.push('      errors: [],');
  lines.push('      componentCount,');
  lines.push('      renderTimeMs,');
  lines.push('    };');
  lines.push('  } catch (error) {');
  lines.push('    if (error instanceof Response) {');
  lines.push('      const __thrownRedirect = __readOpenElementRedirectResponse(error);');
  lines.push('      if (__thrownRedirect.kind === "redirect") {');
  lines.push(
    '        return { html: "", status: __thrownRedirect.redirect.status, redirect: { location: __thrownRedirect.redirect.location, status: __thrownRedirect.redirect.status }, errors: [], componentCount: 0, renderTimeMs: 0 };',
  );
  lines.push('      }');
  lines.push('    }');
  lines.push('    const __redirect = __readOpenElementRedirect(error);');
  lines.push('    if (__redirect) {');
  lines.push(
    '      const html = wrapInDocument(__statusHtml("Redirect", "Redirecting to " + __redirect.location), {',
  );
  lines.push('        title: "Redirect",');
  lines.push(
    `        lang: lang || locale || ${quoteGeneratedJavaScriptValue(desc.document.lang)},`,
  );
  lines.push('        headExtras: headExtrasValue,');
  lines.push(
    `        allowHeadExtrasScripts: ${JSON.stringify(desc.document.allowHeadExtrasScripts)},`,
  );
  lines.push('      });');
  lines.push(
    '      return { html, status: __redirect.status, redirect: { location: __redirect.location, status: __redirect.status }, errors: [], componentCount: 0, renderTimeMs: 0 };',
  );
  lines.push('    }');
  lines.push('    if (__isOpenElementNotFound(error)) {');
  lines.push(
    '      const html = wrapInDocument(__statusHtml("404 Not Found", error.message || "Not Found"), {',
  );
  lines.push('        title: "404 Not Found",');
  lines.push(
    `        lang: lang || locale || ${quoteGeneratedJavaScriptValue(desc.document.lang)},`,
  );
  lines.push('        headExtras: headExtrasValue,');
  lines.push(
    `        allowHeadExtrasScripts: ${JSON.stringify(desc.document.allowHeadExtrasScripts)},`,
  );
  lines.push('      });');
  lines.push(
    '      return { html, status: 404, notFound: true, errors: [], componentCount: 0, renderTimeMs: 0 };',
  );
  lines.push('    }');
  lines.push('    const renderError = {');
  lines.push('      code: "OPEN_ELEMENT_RENDER_RENDER_FAILED",');
  lines.push('      severity: "error",');
  lines.push('      phase: "render",');
  lines.push('      tagName: info.tagName,');
  lines.push('      message: String(error && error.message ? error.message : error),');
  lines.push('      recoverable: false,');
  lines.push('    };');
  lines.push(
    '    const renderTimeMs = typeof performance !== "undefined" ? performance.now() - startTime : 0;',
  );
  // Error-boundary parity with the request-time route handler: render the
  // nearest enclosing `_error.tsx` boundary at status 500 inside the same
  // renderer/layout/document wraps, then report the caught failure as a
  // RenderError. A throwing boundary falls back to the built-in 500 page.
  if (hasErrorBoundaries) {
    lines.push(
      '    const __errorBoundary = __resolveErrorBoundary(routePath, __failedLayoutScope);',
    );
    lines.push('    if (__errorBoundary !== undefined) {');
    lines.push('      try {');
    lines.push('        const __boundaryPage = __pageDefinition(__errorBoundary.module);');
    lines.push(
      '        const __errorContext = { status: 500, error, data: undefined, actionData: undefined, params, request: __request, locale, route: loadContext.route, meta: routeMeta };',
    );
    // The resolved document is set up BEFORE the boundary re-render: the
    // render reports its light-root stylesheets into `__documentStyles`
    // (alpha15 S lane, S-C1.2), and the wrap below reads both. Same context
    // object, same order as the success path.
    lines.push(
      ...documentResolutionSetupLines(
        '__boundaryPage',
        '__errorContext',
        '        ',
        hasRouteDocumentStyles ? 'routePath' : undefined,
      ),
    );
    lines.push(...routeHeadExtrasStatements('headExtrasValue', '        '));
    lines.push(
      ...pageRenderLines({
        indent: '        ',
        binding: 'let',
        name: '__errorHtml',
        pageExpr: '__boundaryPage',
        tagExpr: 'info.tagName',
        propsExpr: '{ status: 500, error }',
        routeExpr: 'routePath',
        shape: { functionPage: true, generatedElementPage: false },
        generatedElementPage: false,
      }),
    );
    lines.push(
      '        for (const { scope: __layoutScope, renderer } of __matchingRendererScopes(routePath)) {',
    );
    lines.push(
      '          if (!__errorLayoutAllowed(__layoutScope, __failedLayoutScope)) continue;',
    );
    lines.push(
      '          __errorHtml = await renderer.wrap(__errorHtml, __rendererContext(routePath, params));',
    );
    lines.push('        }');
    lines.push(
      '        const errorContent = __renderLayout(__errorHtml, routePath, { locale, routeMeta, documentStyles: __documentStyles });',
    );
    lines.push(
      '        const errorComponentCount = (errorContent.match(/<template shadowrootmode="open"/g) || []).length;',
    );
    lines.push('        const errorHtml = wrapInDocument(errorContent, {');
    for (const optionLine of documentWrapOptionsLines({
      contentExpr: 'errorContent',
      titleExpr: `title || __doc.title || ${quoteGeneratedJavaScriptValue(desc.document.title)}`,
      langExpr: `lang || __doc.lang || ${quoteGeneratedJavaScriptValue(desc.document.lang)}`,
      headExtrasExpr: '__routeHeadExtras',
      allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
      headExtrasMayInjectIslands:
        desc.document.headExtrasMayInjectIslands ?? desc.document.allowHeadExtrasScripts,
    })) {
      lines.push(`          ${optionLine}`);
    }
    lines.push('        });');
    lines.push(
      '        return { html: errorHtml, status: 500, errors: [renderError], componentCount: errorComponentCount, renderTimeMs };',
    );
    lines.push('      } catch (errorBoundaryFailure) {');
    lines.push(
      "        console.error('[openElement] Error boundary failed for ' + routePath + ':', errorBoundaryFailure);",
    );
    lines.push('      }');
    lines.push('    }');
  }
  lines.push(
    "    console.error('[openElement] renderRoute failed for ' + routePath + ':', error);",
  );
  lines.push(
    '    const detail = import.meta.env.PROD ? "Internal Server Error" : String(error && error.stack ? error.stack : error);',
  );
  lines.push(
    '    const html = wrapInDocument(__statusHtml("500 Internal Server Error", detail), {',
  );
  lines.push('      title: "500 Internal Server Error",');
  lines.push(`      lang: lang || locale || ${quoteGeneratedJavaScriptValue(desc.document.lang)},`);
  lines.push('      headExtras: headExtrasValue,');
  lines.push(
    `      allowHeadExtrasScripts: ${JSON.stringify(desc.document.allowHeadExtrasScripts)},`,
  );
  lines.push('    });');
  lines.push(
    '    return { html, status: 500, errors: [renderError], componentCount: 0, renderTimeMs };',
  );
  lines.push('  }');
  lines.push('}');
  lines.push('');

  // --- getStaticPaths ---
  lines.push('/**');
  lines.push(' * Get static paths for a dynamic route.');
  lines.push(' * Returns [] for non-dynamic routes.');
  lines.push(' */');
  lines.push('export async function getStaticPaths(routePath) {');
  lines.push('  const info = routeInfo.find(r => r.path === routePath);');
  lines.push('  if (!info || !info.isDynamic) return [];');
  const dynamicRoutes = desc.pageRoutes.filter((r) => r.isDynamic);
  if (dynamicRoutes.length > 0) {
    lines.push("  // Dispatch to the route module's getStaticPaths()");
    for (const r of dynamicRoutes) {
      lines.push(`  if (routePath === ${quoteGeneratedJavaScriptValue(r.path)}) {`);
      if (Object.hasOwn(adapterStaticPaths, r.path)) {
        lines.push(`    return ${JSON.stringify(adapterStaticPaths[r.path])};`);
      }
      lines.push(
        `    if (typeof ${r.varName}.staticPaths === 'function') return await ${r.varName}.staticPaths();`,
      );
      lines.push(`    if (typeof ${r.varName}.getStaticPaths === 'function') {`);
      lines.push(`      return await ${r.varName}.getStaticPaths();`);
      lines.push(`    }`);
      // OE-ROUTE-007 runtime guard: a non-function staticPaths export
      // (re-export, mistyped expression, or an export only the runtime can
      // inspect) must fail the build instead of silently emitting zero pages.
      // Request-time dynamic routes legitimately have no staticPaths.
      lines.push(`    if (info.rendering !== "dynamic") {`);
      lines.push(
        `      const error = new Error("OE-ROUTE-007 staticPaths() for " + routePath + " must be a function returning an array of parameter objects (check its export type/value)");`,
      );
      lines.push(`      error.code = "OE-ROUTE-007";`);
      lines.push(`      throw error;`);
      lines.push(`    }`);
      lines.push(`    return [];`);
      lines.push(`  }`);
    }
  }
  lines.push('  return [];');
  lines.push('}');

  return lines.join('\n');
}
