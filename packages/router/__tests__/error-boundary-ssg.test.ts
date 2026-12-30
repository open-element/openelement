/**
 * `_error.tsx` in the generated SSG `renderRoute()` catch path.
 *
 * The real generated section runs against the same error-boundary runtime
 * helpers the entry orchestrator emits (`renderErrorBoundaryRuntime`), with
 * compiled-boundary module stand-ins. Pins:
 * - loader/render failures render the nearest boundary at status 500 with the
 *   caught RenderError, wrapped by the route's layouts;
 * - a directory `_layout` failure goes to the parent boundary (and the failing
 *   layout is not re-applied); a root layout failure falls back to the
 *   built-in 500 status page;
 * - a throwing boundary falls back to the built-in 500 page and logs;
 * - redirect/notFound short-circuit before the boundary.
 */
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderSsgSection } from '../src/vite/internal/ssg/entry-render-ssg.ts';
import { renderErrorBoundaryRuntime } from '../src/vite/internal/ssg/entry-route-helpers.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

const routes: RouteEntry[] = [
  { path: '/ok', filePath: 'ok.tsx', type: 'page', varName: 'ok_route', tagName: 'ok-page' },
  {
    path: '/boom',
    filePath: 'boom.tsx',
    type: 'page',
    varName: 'boom_route',
    tagName: 'boom-page',
  },
  {
    path: '/redirect',
    filePath: 'redirect.tsx',
    type: 'page',
    varName: 'redirect_route',
    tagName: 'redirect-page',
  },
  {
    path: '/missing',
    filePath: 'missing.tsx',
    type: 'page',
    varName: 'missing_route',
    tagName: 'missing-page',
  },
  {
    path: '/section/x',
    filePath: 'section/x.tsx',
    type: 'page',
    varName: 'section_x_route',
    tagName: 'section-page',
  },
  {
    path: '/section/layout-fail',
    filePath: 'section/layout-fail.tsx',
    type: 'page',
    varName: 'section_layout_fail_route',
    tagName: 'section-layout-fail-page',
  },
  {
    path: '/layout-fail',
    filePath: 'layout-fail.tsx',
    type: 'page',
    varName: 'layout_fail_route',
    tagName: 'layout-fail-page',
  },
  {
    path: '/broken',
    filePath: 'broken/x.tsx',
    type: 'page',
    varName: 'broken_route',
    tagName: 'broken-page',
  },
  {
    path: '/_layout',
    filePath: '_layout.tsx',
    type: 'special',
    special: 'renderer',
    varName: 'Special_renderer_root',
  },
  {
    path: '/section/_layout',
    filePath: 'section/_layout.tsx',
    type: 'special',
    special: 'renderer',
    varName: 'Special_renderer_section',
  },
  {
    path: '/_error',
    filePath: '_error.tsx',
    type: 'special',
    special: 'error',
    varName: 'Special_error_root',
  },
  {
    path: '/broken/_error',
    filePath: 'broken/_error.tsx',
    type: 'special',
    special: 'error',
    varName: 'Special_error_broken',
  },
  {
    path: '/section/_error',
    filePath: 'section/_error.tsx',
    type: 'special',
    special: 'error',
    varName: 'Special_error_section',
  },
];

let errorLog: MockInstance;
beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  errorLog.mockRestore();
});

interface RenderResult {
  html: string;
  status?: number;
  redirect?: { location: string; status: number };
  notFound?: boolean;
  errors: Array<{ code: string; message: string; phase: string; tagName: string }>;
  componentCount: number;
  renderTimeMs: number;
}

async function loadRenderRoute(): Promise<(path: string) => Promise<RenderResult>> {
  const desc = buildEntryDescriptor(routes, { ssg: true, layout: false });
  const helperLines: string[] = [];
  renderErrorBoundaryRuntime(helperLines, desc.errorBoundaries ?? [], desc.renderers);
  const section = renderSsgSection(desc).replaceAll('import.meta.env.PROD', 'false');
  const harness = `
const __headExtras = "";
const $ok_route = { default: { openElementPage: {} } };
const $boom_route = { loader: async () => { throw new Error("boom reason"); }, default: { openElementPage: {} } };
const $redirect_route = { loader: async () => { throw { __openRedirect: true, location: "/login", status: 302 }; }, default: { openElementPage: {} } };
const $missing_route = { loader: async () => { throw { __openNotFound: true, message: "gone" }; }, default: { openElementPage: {} } };
const $section_x_route = { loader: async () => { throw new Error("section boom"); }, default: { openElementPage: {} } };
const $section_layout_fail_route = { default: { openElementPage: {} } };
const $layout_fail_route = { default: { openElementPage: {} } };
const $broken_route = { loader: async () => { throw new Error("trigger broken"); }, default: { openElementPage: {} } };
const $Special_renderer_root = { default: { async wrap(content, context) {
  if (context.req.path === "/layout-fail") throw new Error("root layout exploded");
  return "[root-layout]" + content + "[/root-layout]";
} } };
const $Special_renderer_section = { default: { async wrap(content, context) {
  if (context.req.path === "/section/layout-fail") throw new Error("section layout exploded");
  return "[section-layout]" + content + "[/section-layout]";
} } };
const $Special_error_root = { default: { openElementPage: {
  head: (context) => ({ title: "Boundary " + String(context.status) + ":" + String(context.error && context.error.message) }),
  render(props) {
    if (props.status !== 500) throw new Error("unexpected status");
    return "[root-error:" + props.status + ":" + String(props.error.message ?? props.error) + "]";
  },
} } };
const $Special_error_broken = { default: { openElementPage: { render() {
  throw new Error("boundary boom");
} } } };
const $Special_error_section = { default: { openElementPage: { render(props) {
  return "[section-error:" + props.status + ":" + String(props.error.message ?? props.error) + "]";
} } } };
${helperLines.join('\n')}
function __pageDefinition(m) { return m?.default?.openElementPage || {}; }
function __routeMeta() { return {}; }
function __readOpenElementRedirect(e) { return e && e.__openRedirect === true ? { location: e.location, status: e.status } : undefined; }
function __isOpenElementNotFound(e) { return e && e.__openNotFound === true; }
function __statusHtml(title, message) { return "<main><h1>" + title + "</h1><p>" + message + "</p></main>"; }
function wrapInDocument(content, opts) {
  return "<!DOCTYPE html><html lang=\\"" + opts.lang + "\\"><head><title>" + opts.title + "</title></head><body>" + content + "</body></html>";
}
function __ssr(tag, props) { return "[" + tag + "]"; }
function __pageProps() { return {}; }
function __renderFunctionPageAwaited(page, props) { return Promise.resolve().then(() => String(page.render(props))); }
function __clientDocumentResources() { return { scripts: [] }; }
function __resolvePageDocument(head, context) {
  const resolved = typeof head === "function" ? head(context) : head;
  return Object.assign({ links: [] }, resolved);
}
function __renderLayout(content) { return content; }
function createDocumentStyleResources() {
  const links = [];
  return { get links() { return links; }, add(urls) { for (const url of urls) if (!links.includes(url)) links.push(url); } };
}
${section}
`;
  const mod = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(harness));
  return mod.renderRoute;
}

test('SSG renderRoute: loader failure renders the nearest _error boundary inside layouts', async () => {
  const renderRoute = await loadRenderRoute();

  const root = await renderRoute('/boom');
  expect(root.status).toBe(500);
  expect(root.errors).toHaveLength(1);
  expect(root.errors[0]).toMatchObject({
    code: 'OPEN_ELEMENT_RENDER_RENDER_FAILED',
    phase: 'render',
    message: 'boom reason',
  });
  expect(root.html).toContain(
    '<body>[root-layout][root-error:500:boom reason][/root-layout]</body>',
  );
  expect(root.html).not.toContain('boom-page');

  // The nearest nested boundary wins, wrapped by every matching layout
  // (root -> section -> error page).
  const section = await renderRoute('/section/x');
  expect(section.status).toBe(500);
  expect(section.html).toContain(
    '<body>[root-layout][section-layout][section-error:500:section boom][/section-layout][/root-layout]</body>',
  );

  // Healthy page still renders through the success path.
  const ok = await renderRoute('/ok');
  expect(ok.status).toBeUndefined();
  expect(ok.html).toContain('<body>[root-layout][ok-page][/root-layout]</body>');
});

test('SSG renderRoute: a subdirectory layout failure goes to the parent boundary; root layout fail falls back', async () => {
  const renderRoute = await loadRenderRoute();
  const sectionLayoutFail = await renderRoute('/section/layout-fail');
  expect(sectionLayoutFail.status).toBe(500);
  expect(sectionLayoutFail.errors[0]?.message).toBe('section layout exploded');
  // Root `_error` catches; the failing section layout is not applied again.
  expect(sectionLayoutFail.html).toContain(
    '<body>[root-layout][root-error:500:section layout exploded][/root-layout]</body>',
  );
  expect(sectionLayoutFail.html).not.toContain('[section-layout]');

  const rootLayoutFail = await renderRoute('/layout-fail');
  expect(rootLayoutFail.status).toBe(500);
  expect(rootLayoutFail.errors[0]?.message).toBe('root layout exploded');
  // No boundary scope is a strict ancestor of the root layout scope.
  expect(rootLayoutFail.html).toContain('500 Internal Server Error');
  expect(rootLayoutFail.html).not.toContain('[root-error');
});

test('SSG renderRoute: a throwing _error boundary falls back to the built-in 500 and logs', async () => {
  const renderRoute = await loadRenderRoute();
  const result = await renderRoute('/broken');
  expect(result.status).toBe(500);
  expect(result.errors[0]?.message).toBe('trigger broken');
  expect(result.html).toContain('500 Internal Server Error');
  expect(result.html).toContain('trigger broken');
  expect(result.html).not.toContain('[root-error');
  const lines = errorLog.mock.calls.map((call) => call.map((arg) => String(arg)).join(' '));
  expect(lines.some((line) => line.includes('Error boundary failed for /broken'))).toBe(true);
  expect(lines.some((line) => line.includes('boundary boom'))).toBe(true);
  expect(lines.some((line) => line.includes('renderRoute failed for /broken'))).toBe(true);
});

test('SSG renderRoute: redirect and notFound short-circuit before the error boundary', async () => {
  const renderRoute = await loadRenderRoute();
  const redirect = await renderRoute('/redirect');
  expect(redirect.status).toBe(302);
  expect(redirect.redirect).toEqual({ location: '/login', status: 302 });
  expect(redirect.html).not.toContain('[root-error');
  const notFound = await renderRoute('/missing');
  expect(notFound.status).toBe(404);
  expect(notFound.notFound).toBe(true);
  expect(notFound.html).not.toContain('[root-error');
});

test('SSG renderRoute: _error.tsx head receives { status: 500, error }', async () => {
  const renderRoute = await loadRenderRoute();
  const result = await renderRoute('/boom');
  expect(result.status).toBe(500);
  expect(result.html).toContain('<title>Boundary 500:boom reason</title>');
});
