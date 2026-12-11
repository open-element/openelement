/**
 * @openelement/router — M14-3: the four awaited page channels, on settlement
 * and on rejection.
 *
 * `function-page.test.ts` pins the resolved side of the same real pipeline
 * (compiled fixture → generated entry → the published
 * `renderFunctionPageAwaited` seam). This file adds the negative half — what
 * each channel does when the awaited value REJECTS — and re-runs the resolve
 * assertion per channel so the pair is visible at one head.
 *
 * Both suites use the shared production transform and generated entry harness.
 *
 * Channels and their emitted sites:
 *   1. request-time GET      → entry-codegen.ts routeRenderStatement
 *   2. styled 404            → entry-not-found-codegen.ts static degrade
 *   3. SSG renderRoute       → entry-render-ssg.ts OPEN_ELEMENT_RENDER_RENDER_FAILED
 *   4. GET error boundary    → entry-codegen.ts 500 re-render (status 500)
 */
import { expect, test } from 'vitest';
import type { RouteEntry } from '@openelement/protocol/framework';
import { useFunctionPageHarness } from './function-page-testlib.ts';

const { writeTransformedRoute, loadRequestTimeHandler, loadSsgRenderRoute, loadNotFoundHandler } =
  useFunctionPageHarness('/proj/app/routes/awaited.tsx');

const FUNCTION_ROUTE: RouteEntry = {
  path: '/awaited',
  filePath: 'awaited.tsx',
  type: 'page',
  varName: 'pageAwaited',
  definePage: true,
  functionPage: 'AwaitedPage',
};

const NOT_FOUND_ROUTE: RouteEntry = {
  path: '/404',
  filePath: '404.tsx',
  type: 'page',
  varName: 'page404',
  definePage: true,
  functionPage: 'NotFoundPage',
};

// ─── Sources ────────────────────────────────────────────────────────────────

const SETTLED_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function settled() { return Promise.resolve("settled-value"); }',
  'export async function AwaitedPage() {',
  '  return <p id="awaited-marker">{await settled()}</p>;',
  '}',
  'export default definePage(AwaitedPage);',
].join('\n');

const REJECTING_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function fail() { return Promise.reject(new Error("boom-origin")); }',
  'export async function AwaitedPage() {',
  '  return <p id="awaited-marker">{await fail()}</p>;',
  '}',
  'export default definePage(AwaitedPage);',
].join('\n');

const SETTLED_NOT_FOUND_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function settled() { return Promise.resolve("not-found-settled"); }',
  'export async function NotFoundPage() {',
  '  return <p id="not-found-marker">{await settled()}</p>;',
  '}',
  'export default definePage(NotFoundPage);',
].join('\n');

const REJECTING_NOT_FOUND_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function fail() { return Promise.reject(new Error("boom-404")); }',
  'export async function NotFoundPage() {',
  '  return <p id="not-found-marker">{await fail()}</p>;',
  '}',
  'export default definePage(NotFoundPage);',
].join('\n');

const ERROR_BOUNDARY_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function settled() { return Promise.resolve("recovered-value"); }',
  "export const loader = async () => { throw new Error('loader-exploded'); };",
  'export async function AwaitedPage() {',
  '  return <h1>{await settled()}</h1>;',
  '}',
  'export default definePage(AwaitedPage, { error: () => ({}) });',
].join('\n');

const REJECTING_BOUNDARY_PAGE = [
  "import { definePage } from '@openelement/router';",
  'export function fail() { return Promise.reject(new Error("boom-boundary")); }',
  "export const loader = async () => { throw new Error('loader-exploded'); };",
  'export async function AwaitedPage() {',
  '  return <h1>{await fail()}</h1>;',
  '}',
  'export default definePage(AwaitedPage, { error: () => ({}) });',
].join('\n');

// ─── 1. Request-time GET ────────────────────────────────────────────────────

test('GET: the request-time channel renders the settled value', async () => {
  const { file, code } = await writeTransformedRoute(SETTLED_PAGE);
  expect(code).toContain('export async function AwaitedPage');
  expect(code).toContain('__t(await settled())');
  const run = await loadRequestTimeHandler(FUNCTION_ROUTE, file);
  const { status, html } = await run('/awaited');
  expect(status).toEqual(200);
  expect(html).toContain('<p id="awaited-marker">settled-value</p>');
  expect(html).not.toContain('[object Promise]');
});

test('GET: a rejecting await reaches the error boundary with the original reason', async () => {
  const { file, code } = await writeTransformedRoute(REJECTING_PAGE);
  expect(code).toContain('__t(await fail())');
  const run = await loadRequestTimeHandler(FUNCTION_ROUTE, file);
  const { status, html } = await run('/awaited');
  // No error projector is declared, so the generated catch boundary answers
  // 500 and its dev-mode body carries the original reason (never the page).
  expect(status).toEqual(500);
  expect(html).toContain('boom-origin');
  expect(html).not.toContain('awaited-marker');
  expect(html).not.toContain('[object Promise]');
});

// ─── 2. Styled 404 ─────────────────────────────────────────────────────────

test('404: the not-found channel renders the settled value', async () => {
  const { file } = await writeTransformedRoute(SETTLED_NOT_FOUND_PAGE, '/proj/app/routes/404.tsx');
  const run = await loadNotFoundHandler(NOT_FOUND_ROUTE, file);
  const { status, html } = await run();
  expect(status).toEqual(404);
  expect(html).toContain('<p id="not-found-marker">not-found-settled</p>');
  expect(html).not.toContain('[object Promise]');
});

test('404: a rejecting await degrades to the static 404 page', async () => {
  const { file } = await writeTransformedRoute(
    REJECTING_NOT_FOUND_PAGE,
    '/proj/app/routes/404.tsx',
  );
  const run = await loadNotFoundHandler(NOT_FOUND_ROUTE, file);
  const { status, html } = await run();
  // entry-not-found-codegen.ts:105-114 — the fallback never 500s and never
  // leaks the render reason; it answers the plain status page with 404.
  expect(status).toEqual(404);
  expect(html).toContain('<main><h1>404 Not Found</h1></main>');
  expect(html).not.toContain('boom-404');
  expect(html).not.toContain('not-found-marker');
  expect(html).not.toContain('[object Promise]');
});

// ─── 3. SSG renderRoute ────────────────────────────────────────────────────

test('SSG: renderRoute renders the settled value', async () => {
  const { file } = await writeTransformedRoute(SETTLED_PAGE);
  const renderRoute = await loadSsgRenderRoute(FUNCTION_ROUTE, file);
  const result = await renderRoute('/awaited');
  expect(result.errors).toEqual([]);
  expect(result.html).toContain('<p id="awaited-marker">settled-value</p>');
  expect(result.html).not.toContain('[object Promise]');
});

test('SSG: a rejecting await reports OPEN_ELEMENT_RENDER_RENDER_FAILED', async () => {
  const { file } = await writeTransformedRoute(REJECTING_PAGE);
  const renderRoute = await loadSsgRenderRoute(FUNCTION_ROUTE, file);
  const result = await renderRoute('/awaited');
  // entry-render-ssg.ts:206-213 — the caught reason becomes the RenderError's
  // message; the render never resolves with a page body.
  expect(result.status).toEqual(500);
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0].code).toEqual('OPEN_ELEMENT_RENDER_RENDER_FAILED');
  expect(result.errors[0].phase).toEqual('render');
  expect(result.errors[0].message).toEqual('boom-origin');
  expect(result.errors[0].recoverable).toEqual(false);
  expect(result.html).toContain('500 Internal Server Error');
  expect(result.html).not.toContain('[object Promise]');
});

// ─── 4. GET error boundary (loader rejection → awaited re-render) ──────────

test('error channel: a throwing loader re-renders the awaited page with status 500', async () => {
  const { file } = await writeTransformedRoute(ERROR_BOUNDARY_PAGE);
  const run = await loadRequestTimeHandler(FUNCTION_ROUTE, file);
  const { status, html } = await run('/awaited');
  expect(status).toEqual(500);
  expect(html).toContain('<h1>recovered-value</h1>');
  expect(html).not.toContain('[object Promise]');
});

test('error channel: a rejecting boundary re-render keeps the loader reason and 500', async () => {
  const { file } = await writeTransformedRoute(REJECTING_BOUNDARY_PAGE);
  const run = await loadRequestTimeHandler(FUNCTION_ROUTE, file);
  const { status, html } = await run('/awaited');
  // The boundary's own awaited re-render rejects too: the inner catch drops
  // to the outer 500 fallback, which keeps the ORIGINAL loader reason.
  expect(status).toEqual(500);
  expect(html).toContain('loader-exploded');
  expect(html).not.toContain('boom-boundary');
  expect(html).not.toContain('[object Promise]');
});
