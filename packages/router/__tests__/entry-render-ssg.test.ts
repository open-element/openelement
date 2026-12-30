/**
 * @openelement/router - entry-render-ssg.ts tests
 *
 * Behavioral tests for the generated SSG renderRoute(): the generated code
 * is executed in a data: module with mocked entry-level dependencies so the
 * loader/render error paths (redirect, 404, 500 + errors collection) are
 * exercised for real, not just string-matched.
 */
import { expect, test } from 'vitest';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderSsgSection } from '../src/vite/internal/ssg/entry-render-ssg.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

const routes: RouteEntry[] = [
  {
    path: '/boom',
    filePath: 'boom.tsx',
    type: 'page',
    varName: 'boom_route',
    tagName: 'boom-page',
  },
];

test('an API-only SSG entry exposes an empty page catalogue and rejects unknown pages', async () => {
  const desc = buildEntryDescriptor(
    [{ type: 'api', path: '/api', filePath: 'api.ts', varName: 'api' }],
    { ssg: true },
  );
  const section = renderSsgSection(desc);
  const entry = await import(`data:text/javascript,${encodeURIComponent(section)}`);
  expect(entry.routeInfo).toEqual([]);
  for (const path of ['/api', '/missing']) {
    await expect(entry.getStaticPaths(path)).resolves.toEqual([]);
    await expect(entry.renderRoute(path)).rejects.toThrow(
      `[openElement] renderRoute: route not found: ${path}`,
    );
  }
});

interface RenderedPage {
  html: string;
  status?: number;
  errors: Array<{
    code: string;
    severity: string;
    phase: string;
    tagName: string;
    message: string;
  }>;
  componentCount: number;
  renderTimeMs: number;
}

/**
 * Execute the generated SSG section with mocked entry-level dependencies.
 * The generated code runs verbatim, except import.meta.env.PROD which is
 * replaced the same way Vite's define would at bundle time.
 */
async function loadGeneratedRenderRoute(options: {
  renderLayoutBody: string;
  loaderBody?: string;
  prod?: boolean;
  /** Configured document head (`openElement({ head: { lang } })`). */
  html?: { lang?: string; title?: string };
}): Promise<(path: string, opts?: Record<string, unknown>) => Promise<RenderedPage>> {
  const desc = buildEntryDescriptor(routes, {
    ssg: true,
    ...(options.html === undefined ? {} : { html: options.html }),
  });
  const section = renderSsgSection(desc).replaceAll(
    'import.meta.env.PROD',
    options.prod ? 'true' : 'false',
  );

  const harness = `
const $boom_route = {
  loader: ${options.loaderBody ?? 'undefined'},
  default: class BoomPage {},
};
function __pageDefinition(m) { return m?.default?.openElementPage || {}; }
function __resolvePageTag(routeModule, fallback) {
  const program = routeModule && routeModule.default && routeModule.default.__partProgram;
  return program && typeof program.tag === "string" && program.tag.includes("-") ? program.tag : fallback;
}
function __routeMeta() { return {}; }
function __readOpenElementRedirect(e) { return e && e.__openRedirect === true ? { location: e.location, status: e.status } : undefined; }
function __isOpenElementNotFound(e) { return e && e.__openNotFound === true; }
function __isSafeRedirectTarget(location) {
  if (!location) return false;
  for (const char of location) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) return false;
  }
  if (location.startsWith("/")) return !location.startsWith("//") && !location.startsWith("/\\\\");
  if (!/^https?:\\/\\//i.test(location)) return false;
  try {
    const url = new URL(location);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
function __readOpenElementRedirectResponse(response) {
  if (!response || typeof response !== "object") return { kind: "not-redirect" };
  const status = response.status;
  if (typeof status !== "number" || ![301, 302, 303, 307, 308].includes(status)) return { kind: "not-redirect" };
  const headers = response.headers;
  if (!headers || typeof headers.get !== "function") return { kind: "invalid-redirect" };
  const location = headers.get("location");
  if (typeof location !== "string" || !__isSafeRedirectTarget(location)) return { kind: "invalid-redirect" };
  return {
    kind: "redirect",
    redirect: {
      location,
      status,
      statusText: typeof response.statusText === "string" ? response.statusText : "",
      headers: new Headers(headers),
      body: response.body ?? null,
    },
  };
}
function __statusHtml(title, message) { return "<main><h1>" + title + "</h1><p>" + message + "</p></main>"; }
function wrapInDocument(content, opts) {
  const styleLinks = (opts.styleLinks || [])
    .map((href) => '<link rel="stylesheet" href="' + href + '" data-oe-static-styles />')
    .join("");
  return "<!DOCTYPE html><html lang=\\"" + opts.lang + "\\"><head><title>" + opts.title + "</title>" + styleLinks + "</head><body>" + content + "</body></html>";
}
function __ssr(tag, props) { return tag + (props.context.locale ? ":" + props.context.locale : ""); }
function __pageProps(routeModule, context) { return { context: context }; }
function __clientDocumentResources() { return { scripts: [{ type: "module", src: "/client/islands/client.js" }] }; }
// Faithful miniature of @openelement/router/internal/document resolvePageDocument (#1326):
// resolver heads receive the same context object; lang carries the locale;
// links default to []; the render wiring's client-script descriptors ride the
// resolved document (#1471). Resolution policy itself is unit-tested in
// packages/router/__tests__/document.test.ts and end-to-end in the app-flow
// fixtures; here we only pin the renderRoute wiring.
function __resolvePageDocument(head, context, clientScripts) {
  const resolved = typeof head === "function" ? head(context) : head;
  const doc = Object.assign({ links: [] }, resolved);
  if (context && context.locale) doc.lang = context.locale;
  if (clientScripts && clientScripts.length > 0) doc.clientScripts = clientScripts;
  return doc;
}
function __renderLayout(pageHtml, routePath) { ${options.renderLayoutBody} }
// Faithful miniature of Element's document stylesheet collection (alpha15 S
// lane, S-C1.2): one per render, deduplicated in discovery order, serialized
// by the wrap above. The page render reports light-root sheets into it.
function createDocumentStyleResources() {
  const links = [];
  return {
    get links() { return links; },
    add(urls) { for (const url of urls) if (!links.includes(url)) links.push(url); },
  };
}
`;

  const mod = await import(
    'data:text/javascript;charset=utf-8,' + encodeURIComponent(harness + section)
  );
  return mod.renderRoute;
}

test('renderRoute: happy path returns html with empty errors', async () => {
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "<div>ok " + pageHtml + "</div>";',
  });
  const result = await renderRoute('/boom');
  expect(result.html).toContain('<div>ok boom-page</div>');
  expect(result.status).toEqual(undefined);
  expect(result.errors).toEqual([]);
});

test('renderRoute: with no locale the configured document lang reaches <html lang>', async () => {
  // FRM-01/ADR-0172 priority below i18n: no derived locale on a single-locale
  // site, so the configured head.lang is the language the document carries.
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "<div>" + pageHtml + "</div>";',
    html: { lang: 'zh-CN' },
  });
  const result = await renderRoute('/boom');
  expect(result.html).toContain('<html lang="zh-CN">');
});

test('renderRoute: a derived i18n locale overrides the configured document lang', async () => {
  // FRM-01/ADR-0172 priority above config: when a locale is actually
  // resolved, it is the document language, even over an explicit head.lang.
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "<div>" + pageHtml + "</div>";',
    html: { lang: 'zh-CN' },
  });
  const result = await renderRoute('/boom', { locale: 'en' });
  expect(result.html).toContain('<html lang="en">');
  expect(result.html.includes('lang="zh-CN"')).toEqual(false);
});

test('renderRoute: locale reaches the page props projector', async () => {
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "<div>" + pageHtml + "</div>";',
  });
  const result = await renderRoute('/boom', { locale: 'zh-CN' });
  expect(result.html).toContain('<div>boom-page:zh-CN</div>');
});

test('renderRoute: render failure produces defined 500 and collects a RenderError', async () => {
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'throw new Error("render exploded");',
  });
  const result = await renderRoute('/boom');
  expect(result.status).toEqual(500);
  expect(result.html).toContain('500 Internal Server Error');
  expect(result.errors.length).toEqual(1);
  expect(result.errors[0].code).toEqual('OPEN_ELEMENT_RENDER_RENDER_FAILED');
  expect(result.errors[0].severity).toEqual('error');
  expect(result.errors[0].phase).toEqual('render');
  expect(result.errors[0].tagName).toEqual('boom-page');
  expect(result.errors[0].message).toEqual('render exploded');
});

test('renderRoute: loader failure produces defined 500 and collects a RenderError', async () => {
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "unreachable";',
    loaderBody: 'async () => { throw new Error("loader exploded"); }',
  });
  const result = await renderRoute('/boom');
  expect(result.status).toEqual(500);
  expect(result.errors.length).toEqual(1);
  expect(result.errors[0].message).toEqual('loader exploded');
});

test('renderRoute: production mode hides the error stack from the 500 page', async () => {
  const renderRoute = await loadGeneratedRenderRoute({
    renderLayoutBody: 'throw new Error("render exploded");',
    prod: true,
  });
  const result = await renderRoute('/boom');
  expect(result.status).toEqual(500);
  expect(
    !result.html.includes('render exploded'),
    'prod 500 page must not leak error details',
  ).toBeTruthy();
  // The structured error is still collected for observability.
  expect(result.errors[0].message).toEqual('render exploded');
});

test('renderRoute: redirect and not-found still short-circuit with status pages', async () => {
  const redirect = await loadGeneratedRenderRoute({
    renderLayoutBody: 'throw { __openRedirect: true, location: "/login", status: 302 };',
  });
  const redirectResult = await redirect('/boom');
  expect(redirectResult.status).toEqual(302);
  expect(redirectResult.errors).toEqual([]);

  const notFound = await loadGeneratedRenderRoute({
    renderLayoutBody: 'throw { __openNotFound: true, message: "gone" };',
  });
  const notFoundResult = await notFound('/boom');
  expect(notFoundResult.status).toEqual(404);
  expect(notFoundResult.errors).toEqual([]);
});

test('renderRoute: loader Response redirects are validated; unsafe targets fail closed', async () => {
  const safe = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "unreachable";',
    loaderBody: 'async () => new Response(null, { status: 302, headers: { Location: "/login" } })',
  });
  const safeResult = await safe('/boom');
  expect(safeResult.status).toEqual(302);
  expect(safeResult.redirect).toEqual({ location: '/login', status: 302 });

  const unsafeReturn = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "unreachable";',
    loaderBody:
      'async () => new Response(null, { status: 302, headers: { Location: "//evil.example/steal" } })',
  });
  const unsafeReturnResult = await unsafeReturn('/boom');
  expect(unsafeReturnResult.status).toEqual(500);
  expect(unsafeReturnResult.redirect).toEqual(undefined);

  const unsafeThrow = await loadGeneratedRenderRoute({
    renderLayoutBody: 'return "unreachable";',
    loaderBody:
      'async () => { throw new Response(null, { status: 302, headers: { Location: "//evil.example/steal" } }); }',
  });
  const unsafeThrowResult = await unsafeThrow('/boom');
  expect(unsafeThrowResult.status).toEqual(500);
  expect(unsafeThrowResult.redirect).toEqual(undefined);
});
