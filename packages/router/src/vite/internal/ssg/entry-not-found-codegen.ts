/**
 * Styled 404 route emission.
 *
 * Generate the notFound terminal (#923): unmatched paths render the
 * /404 page with a 404 status. Any failure inside the fallback degrades to
 * the plain status page — the fallback itself never 500s.
 */
import type { PageRouteDecl, RendererDecl } from '@openelement/protocol/ssg';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import {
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

interface RouteHandlerDocConfig {
  title: string;
  lang: string;
  headExtras: string;
  allowHeadExtrasScripts: boolean;
  headExtrasMayInjectIslands?: boolean;
}

export function renderNotFoundRoute(
  lines: string[],
  route: PageRouteDecl,
  renderers: RendererDecl[],
  docConfig: RouteHandlerDocConfig,
  isSSG: boolean,
  routeDocumentStyleLinks?: RouteDocumentStyleLinks,
): void {
  const routeStyleLinksSeed =
    routeDocumentStyleLinks !== undefined && routeDocumentStyleLinks[route.path] !== undefined;
  const headExtrasExpr = isSSG
    ? '__headExtras'
    : quoteGeneratedJavaScriptValue(docConfig.headExtras);
  lines.push('// Styled 404 (#923): unmatched paths render the /404 page with a 404 status');
  lines.push('app.notFound(async (request) => {');
  lines.push('  const c = __requestScope(request);');
  lines.push(`  const __responseHeaders = new Headers();`);
  lines.push(`  return __mergeChannelHeaders(await (async () => {`);
  lines.push(`  let __tag = ${pageRouteTagExpr(route.varName, route.tagName)};`);
  lines.push(`  let __page = ${pageDefinitionExpr(route.varName)};`);
  lines.push(`  let __params = {};`);
  lines.push(`  let __routeMetaValue = ${routeMetaExpr(route.varName)};`);
  lines.push(
    `  const __routeContext = { path: ${quoteGeneratedJavaScriptValue(route.path)}, filePath: ${quoteGeneratedJavaScriptValue(
      route.filePath,
    )} };`,
  );
  lines.push(`  c.header('Cache-Control', 'no-store');`);
  lines.push(`  try {`);
  requestLoadContextLines(lines, '    ');
  lines.push(
    `    const __data = typeof ${route.varName}.loader === "function" ? await ${route.varName}.loader(__loadContext) : undefined`,
  );
  // A loader redirect short-circuits the styled 404 with the same contract as
  // a normal GET page: one snapshot read supplies the rebuilt response's
  // status/headers/body, else fail closed instead of emitting an unsafe
  // Location.
  lines.push(`    if (__data instanceof Response) {`);
  lines.push(`      const __loaderRedirect = __readOpenElementRedirectResponse(__data);`);
  lines.push(`      if (__loaderRedirect.kind === "redirect") {`);
  lines.push(
    `        return new Response(__loaderRedirect.redirect.body, { status: __loaderRedirect.redirect.status, statusText: __loaderRedirect.redirect.statusText, headers: __loaderRedirect.redirect.headers });`,
  );
  lines.push(`      }`);
  lines.push(
    `      if (__loaderRedirect.kind === "invalid-redirect") throw new Error("GET loader redirect Response must carry a safe Location header");`,
  );
  lines.push(`    }`);
  // #1326: the styled-404 page's head resolves through the same Document seam
  // as any other page (its loader data included).
  requestTimePageContextLines(lines, {
    dataExpr: '__data',
    actionDataExpr: 'undefined',
    indent: '    ',
    ...(routeStyleLinksSeed ? { routePathExpr: quoteGeneratedJavaScriptValue(route.path) } : {}),
  });
  // ONE shared render emission (S3-05): the styled 404 is a page pipeline like
  // the page/action handlers, so the build-time render shape (server function
  // arm + the generated-page-root channel) is read from the same mapping. The
  // hand-written copy used to drop `generatedPageRoot`, so a generated-element
  // /404 page rendered without the page-root marker.
  const renderShape = pageRenderShapeOf(route);
  lines.push(
    ...pageRenderLines({
      indent: '    ',
      binding: 'let',
      name: '__content',
      pageExpr: '__page',
      tagExpr: '__tag',
      propsExpr: `__pageProps(${route.varName}, __pageContext)`,
      routeExpr: quoteGeneratedJavaScriptValue(route.path),
      shape: renderShape,
      generatedElementPage: renderShape.generatedElementPage,
    }),
  );
  lines.push('');
  for (const renderer of renderers.filter((r) => rendererScopeMatches(route.path, r.scope))) {
    lines.push(`    __content = await ${renderer.varName}.default.wrap(__content, c)`);
  }
  lines.push(
    `    const content = __renderLayout(__content, ${quoteGeneratedJavaScriptValue(
      route.path,
    )}, { locale: __pageContext.locale, routeMeta: __routeMetaValue, documentStyles: __documentStyles })`,
  );
  lines.push(`    return __documentResponse(c, content, documentStreamParts({`);
  for (const optionLine of documentWrapOptionsLines({
    contentExpr: 'content',
    titleExpr: `__doc.title || ${quoteGeneratedJavaScriptValue(docConfig.title)}`,
    langExpr: `__doc.lang || ${quoteGeneratedJavaScriptValue(docConfig.lang)}`,
    headExtrasExpr,
    allowHeadExtrasScripts: docConfig.allowHeadExtrasScripts,
    headExtrasMayInjectIslands:
      docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts,
    cspNonce: true,
  })) {
    lines.push(`      ${optionLine}`);
  }
  lines.push(`    }), 404)`);
  lines.push(`  } catch (err) {`);
  lines.push(`    const __redirect = __readOpenElementRedirect(err);`);
  lines.push(`    if (__redirect) return c.redirect(__redirect.location, __redirect.status);`);
  lines.push(`    if (err instanceof Response) {`);
  lines.push(`      const __thrownRedirect = __readOpenElementRedirectResponse(err);`);
  lines.push(`      if (__thrownRedirect.kind === "redirect") {`);
  lines.push(
    `        return new Response(__thrownRedirect.redirect.body, { status: __thrownRedirect.redirect.status, statusText: __thrownRedirect.redirect.statusText, headers: __thrownRedirect.redirect.headers });`,
  );
  lines.push(`      }`);
  lines.push(`    }`);
  lines.push(`    console.error('[openElement] 404 page render failed:', err);`);
  lines.push(
    `    return __documentResponse(c, __statusHtml("404 Not Found", "Not Found"), documentStreamParts({ title: "404 Not Found", lang: ${quoteGeneratedJavaScriptValue(
      docConfig.lang,
    )}, headExtras: ${headExtrasExpr}, allowHeadExtrasScripts: ${JSON.stringify(
      docConfig.allowHeadExtrasScripts,
    )}, cspNonce: c.get('cspNonce')${
      (docConfig.headExtrasMayInjectIslands ?? docConfig.allowHeadExtrasScripts)
        ? `, ...__clientDocumentResources('', ${headExtrasExpr})`
        : ''
    } }), 404);`,
  );
  lines.push(`  }`);
  // close the IIFE and merge the 404-page loader's channel too.
  lines.push(`})(), __responseHeaders);`);
  lines.push(`});`);
  lines.push('');
}
