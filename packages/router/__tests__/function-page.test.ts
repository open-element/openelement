/**
 * @openelement/router — the server function page lane (R2, alpha15 server
 * architecture).
 *
 * A server function page is the compile-architected page form: a route module
 * exports its TSX component function and the compiler lowers it into a
 * generative HTML constructor (`__h`/`__t`/`__ssr`). `definePage(component)`
 * admits that compiled function as an ES-function value (the class branch is
 * ES class syntax only — no compiled-artifact property is read; M11-1); the
 * route scanner records the `functionPage` fact, and both render channels —
 * the request-time GET handler and the SSG renderRoute — render through the SAME
 * descriptor render, through the same renderer wraps, layout wrap and document
 * wrap the compiled path feeds.
 *
 * The rows below run against the REAL pipeline: the fixture route module is
 * compiled by the real compiler entry, transpiled, imported natively, and fed
 * to the real codegen. The harness routes call the REAL
 * renderFunctionPageAwaited seam (the published full-await entry the generated
 * normal/error/404/SSG paths import) and the REAL props projector, so the
 * assertions see the wire bytes and the boundary codes a browser/deploy would.
 * Direct renderFunctionPage calls stay on the synchronous string contract.
 */

import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import ts from 'typescript';
import { compileServerComponentModule } from '@openelement/compiler';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderPageRoute } from '../src/vite/internal/ssg/entry-codegen.ts';
import { renderSsgSection } from '../src/vite/internal/ssg/entry-render-ssg.ts';
import { renderNotFoundRoute } from '../src/vite/internal/ssg/entry-not-found-codegen.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import {
  FUNCTION_ROUTE_SOURCE,
  PENDING_PAGE,
  ROUTE_FILE,
  XSS_ROUTE,
  blockUntilSuspended,
  functionRoute,
  productionTransform,
} from './function-page-testlib.ts';

let scratch: string;

let serial = 0;

const HARNESS_RUNTIME = `
import { renderFunctionPageAwaited as __renderFunctionPageAwaited, createPagePropsRuntime, pageDefinition as __pageDefinition, routeMeta as __routeMeta } from '@openelement/router/server-runtime';
const __propsRuntime = createPagePropsRuntime({ dangerousKeys: new Set(['__proto__', 'constructor', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', 'hasOwnProperty']) });
const __pageProps = __propsRuntime.pageProps;
const __pageErrorProps = __propsRuntime.pageErrorProps;
function wrapInDocument(content, opts) {
  return '<!DOCTYPE html><html lang="' + opts.lang + '"><head><title>' + opts.title + '</title></head><body>' + content + '</body></html>';
}
function createDocumentStyleResources() {
  const links = [];
  return { get links() { return links; }, add(urls) { for (const url of urls) if (!links.includes(url)) links.push(url); } };
}
function __resolvePageTag(routeModule, fallback) { return fallback; }
function __isOpenElementRedirect(e) { return e && e.__openRedirect === true; }
function __isOpenElementNotFound(e) { return e && e.__openNotFound === true; }
function __statusHtml(title, message) { return '<main><h1>' + title + '</h1></main>'; }
function escapeHtml(text) { return String(text); }
const __locales = [];
function __getDefaultLocale() { return 'en'; }
function __localeFromPath(locales, path, fallback) { return fallback; }
function __ssr(tag, props) { return '<host>' + tag + '</host>'; }
function __renderLayout(content, path) { return '<layout>' + content + '</layout>'; }
function __clientDocumentResources() { return { scripts: [] }; }
function __resolvePageDocument(head, context) {
  const resolved = typeof head === 'function' ? head(context) : head;
  return Object.assign({ links: [] }, resolved);
}
`;

async function loadRequestTimeHandler(
  routes: RouteEntry[],
  routeModuleFile: string,
  options: { layout?: string | false } = {},
) {
  const desc = buildEntryDescriptor(routes, { layout: options.layout ?? false });
  const lines: string[] = [];
  for (const route of desc.pageRoutes) {
    renderPageRoute(
      lines,
      route,
      desc.renderers,
      {
        title: desc.document.title,
        lang: desc.document.lang,
        headExtras: desc.document.headExtras,
        allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
      },
      desc.isSSG,
    );
  }
  const harness = `
${HARNESS_RUNTIME}
import * as $pageAbout from './${routeModuleFile}';
const __pageHandlers = { ${routes.map((route) => `${JSON.stringify(route.path)}: {}`).join(', ')} };
function __requestScope(request) {
  const headers = {};
  return {
    header: (name, value) => { headers[name] = value; },
    get: () => undefined,
    req: { raw: request, path: new URL(request.url).pathname },
    env: {},
    html: (body, status) => new Response(body, { status: status || 200, headers }),
    redirect: (location, status) => new Response(null, { status: status || 302, headers: { Location: String(location) } }),
  };
}
function __mergeChannelHeaders(promise) { return promise; }
${lines.join('\n')}
export async function run(path) {
  const [handler] = __pageHandlers[path].GET;
  const response = await handler(new Request('http://localhost' + path), { params: {} });
  return { status: response.status, html: await response.text() };
}
`.replaceAll('import.meta.env.PROD', 'false');
  const file = join(scratch, `handler-${serial++}.mjs`);
  await writeFile(file, harness);
  const mod = (await import(pathToFileURL(file).href)) as {
    run: (path: string) => Promise<{ status: number; html: string }>;
  };
  return mod.run;
}

async function loadSsgRenderRoute(routes: RouteEntry[], routeModuleFile: string) {
  const desc = buildEntryDescriptor(routes, { ssg: true, layout: false });
  const harness = `
const __headExtras = '';
${HARNESS_RUNTIME}
import * as $pageAbout from './${routeModuleFile}';
${renderSsgSection(desc)}
`.replaceAll('import.meta.env.PROD', 'false');
  const file = join(scratch, `ssg-${serial++}.mjs`);
  await writeFile(file, harness);
  const mod = (await import(pathToFileURL(file).href)) as {
    renderRoute: (
      path: string,
      opts?: Record<string, unknown>,
    ) => Promise<{ html: string; status?: number; errors: Array<{ message: string }> }>;
  };
  return mod.renderRoute;
}

async function writeCompiledRoute(source: string): Promise<string> {
  const compiled = compileServerComponentModule(source, ROUTE_FILE);
  if (compiled === null) throw new Error('the fixture route compiled to nothing');
  const js = ts.transpileModule(compiled.code, {
    fileName: ROUTE_FILE,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const name = `route-${serial++}.mjs`;
  await writeFile(join(scratch, name), js);
  return name;
}

async function writeTransformedRoute(
  source: string,
  id = ROUTE_FILE,
  resolve?: (specifier: string, importer: string) => string | null,
): Promise<{ file: string; code: string }> {
  const code = await productionTransform(source, id, resolve);
  const js = ts.transpileModule(code, {
    fileName: id,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const file = `route-${serial++}.mjs`;
  await writeFile(join(scratch, file), js);
  return { file, code };
}

beforeAll(async () => {
  // The generated harness imports the same BARE specifiers a compiled route
  // module does ('@openelement/router', '@openelement/router/server-runtime',
  // '@openelement/element/server'), which resolve by walking node_modules
  // from the importing file. No ancestor link can be relied on: the repo
  // root links only its own devDependencies (compiler/element/ui — see the
  // lockfile's root importer) and packages/router carries no self-link, so a
  // scratch dir under either one cannot resolve '@openelement/router' in a
  // clean install. This machine happened to carry a hand-made absolute
  // `node_modules/@openelement/router` link, which is why a repo-root
  // invocation passed locally while the canonical one
  // (`vp run @openelement/router#test` → vitest from packages/router) failed
  // on CI with `Cannot find package '@openelement/router'` for all eight
  // harness-driven tests.
  //
  // The scratch dir therefore carries its OWN node_modules with links to the
  // workspace packages, so resolution is identical under any cwd and any
  // install layout. The anchor is this file's location, never
  // `process.cwd()`.
  const repoRoot = join(import.meta.dirname, '..', '..', '..');
  scratch = join(repoRoot, 'node_modules', '.oe-function-page');
  await rm(scratch, { recursive: true, force: true });
  const scope = join(scratch, 'node_modules', '@openelement');
  await mkdir(scope, { recursive: true });
  for (const name of ['router', 'element'] as const) {
    await symlink(join(repoRoot, 'packages', name), join(scope, name), 'dir');
  }
});

afterAll(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

test('request time: a hostile loader payload is escaped by the compiled constructor (real bytes)', async () => {
  const routeModule = await writeCompiledRoute(XSS_ROUTE);
  const run = await loadRequestTimeHandler([functionRoute], routeModule);
  const { status, html } = await run('/about');
  expect(status).toEqual(200);
  // The compiled function rides the ONE text channel (__t). No raw <script>
  // byte may survive anywhere in the document, and the layout wrap composes.
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script');
  expect(html).toContain('<layout>');
  expect(html).toContain('class="bio"');
});

test('request time: the function page renders through the descriptor render seam', async () => {
  const routeModule = await writeCompiledRoute(FUNCTION_ROUTE_SOURCE);
  const run = await loadRequestTimeHandler([functionRoute], routeModule);
  const { status, html } = await run('/about');
  expect(status).toEqual(200);
  expect(html).toContain('<h1>About</h1>');
});

test('request time: a loader-injected children key is refused with OE_PAGE_FUNCTION_PROPS', async () => {
  // The loader data reaches the props record (children is not a dangerous
  // key), and the render seam refuses BEFORE the render function runs: the
  // compiler-owned composition channel is not a loader channel.
  const routeModule = await writeCompiledRoute(
    [
      "import { definePage } from '@openelement/router';",
      "export const loader = async () => ({ children: '<script>alert(1)</script>' });",
      'export function AboutPage(props: { title: string }) {',
      '  return <main><h1>{props.title}</h1></main>;',
      '}',
      'export default definePage(AboutPage);',
    ].join('\n'),
  );
  const run = await loadRequestTimeHandler([functionRoute], routeModule);
  const response = await run('/about');
  // The render seam fails closed: the hostile markup never reaches the wire.
  expect(response.html).not.toContain('<script');
  expect(response.html).toContain('500');
});

test('request time: the error-boundary channel re-renders through the same function page', async () => {
  const routeModule = await writeCompiledRoute(
    [
      "import { definePage } from '@openelement/router';",
      "export const loader = async () => { throw new Error('loader exploded'); };",
      'export function AboutPage(props: { title: string }) {',
      '  return <main><h1>{props.title}</h1></main>;',
      '}',
      'export default definePage(AboutPage, { error: () => ({ title: "recovered" }) });',
    ].join('\n'),
  );
  const run = await loadRequestTimeHandler([functionRoute], routeModule);
  const { status, html } = await run('/about');
  expect(status).toEqual(500);
  expect(html).toContain('<h1>recovered</h1>');
});

test('request time: redirect out of the function-page loader short-circuits with the authored status', async () => {
  // Parity with the template-page redirect row: the redirect channel is the
  // same catch block. A function page's body is a single JSX return (it
  // cannot throw inline), so the throw comes from the route loader — the
  // realistic spelling — and answers the authored 3xx untouched.
  const routeModule = await writeCompiledRoute(
    [
      "import { definePage } from '@openelement/router';",
      "export const loader = async () => { throw Object.assign(new Error('redirect'), { name: 'OpenElementRedirect', __openRedirect: true, location: '/login', status: 302 }); };",
      'export function AboutPage(props: { title: string }) {',
      '  return <main><h1>{props.title}</h1></main>;',
      '}',
      'export default definePage(AboutPage);',
    ].join('\n'),
  );
  const run = await loadRequestTimeHandler([functionRoute], routeModule);
  const response = await run('/about');
  expect(response.status).toEqual(302);
});

test('SSG renderRoute: the function-page branch renders through the same wraps', async () => {
  const routeModule = await writeCompiledRoute(FUNCTION_ROUTE_SOURCE);
  const renderRoute = await loadSsgRenderRoute([functionRoute], routeModule);
  const result = await renderRoute('/about');
  expect(result.status).toEqual(undefined);
  expect(result.errors).toEqual([]);
  expect(result.html).toEqual(
    '<!DOCTYPE html><html lang="en"><head><title>About</title></head><body><layout><main class="about-page"><h1>About</h1></main></layout></body></html>',
  );
});

test('SSG renderRoute: the hostile payload is escaped on the SSG channel too', async () => {
  const routeModule = await writeCompiledRoute(XSS_ROUTE);
  const renderRoute = await loadSsgRenderRoute([functionRoute], routeModule);
  const result = await renderRoute('/about');
  expect(result.errors).toEqual([]);
  expect(result.html).toContain('&lt;script&gt;');
  expect(result.html).not.toContain('<script');
});

test('SSG renderRoute: the function-page error projector re-renders with status 500', async () => {
  const routeModule = await writeCompiledRoute(
    [
      "import { definePage } from '@openelement/router';",
      "export const loader = async () => { throw new Error('loader exploded'); };",
      'export function AboutPage(props: { title: string }) {',
      '  return <main><h1>{props.title}</h1></main>;',
      '}',
      'export default definePage(AboutPage, { error: () => ({ title: "recovered" }) });',
    ].join('\n'),
  );
  const renderRoute = await loadSsgRenderRoute([functionRoute], routeModule);
  const result = await renderRoute('/about');
  expect(result.status).toEqual(500);
  expect(result.html).toContain('<h1>recovered</h1>');
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0].message).toEqual('loader exploded');
});

test('production transform → request handler: no HTML until the awaited value settles', async () => {
  const { file, code } = await writeTransformedRoute(PENDING_PAGE);
  expect(code).toContain('export async function AboutPage');
  expect(code).toContain('__t(await pending())');
  expect(code).toContain("from '@openelement/element/server'");
  expect(code).not.toContain("from '@openelement/element'");
  const run = await loadRequestTimeHandler([functionRoute], file);
  const { tracked } = await blockUntilSuspended(run('/about'));
  const mod = (await import(pathToFileURL(join(scratch, file)).href)) as {
    gate: { resolve?: (value: string) => void };
  };
  expect(typeof mod.gate.resolve).toEqual('function');
  mod.gate.resolve?.('late-value');
  const { status, html } = await tracked;
  expect(status).toEqual(200);
  expect(html).toContain('<p>late-value</p>');
  expect(html).not.toContain('[object Promise]');
  expect(html).not.toContain('<script');
});

test('production transform → SSG renderRoute waits for the same awaited seam', async () => {
  const { file } = await writeTransformedRoute(PENDING_PAGE);
  const renderRoute = await loadSsgRenderRoute([functionRoute], file);
  const { tracked } = await blockUntilSuspended(renderRoute('/about'));
  const mod = (await import(pathToFileURL(join(scratch, file)).href)) as {
    gate: { resolve?: (value: string) => void };
  };
  mod.gate.resolve?.('ssg-value');
  const result = await tracked;
  expect(result.errors).toEqual([]);
  expect(result.html).toContain('<p>ssg-value</p>');
  expect(result.html).not.toContain('[object Promise]');
});

test('production transform → error re-render waits, then keeps the original failure channel', async () => {
  const source = [
    "import { definePage } from '@openelement/router';",
    'export const gate: { resolve?: (value: string) => void } = {};',
    'export function pending() {',
    '  return new Promise<string>((resolve) => { gate.resolve = resolve; });',
    '}',
    "export const loader = async () => { throw new Error('loader exploded'); };",
    'export async function AboutPage() {',
    '  return <h1>{await pending()}</h1>;',
    '}',
    'export default definePage(AboutPage, { error: () => ({ title: "recovered" }) });',
  ].join('\n');
  const { file } = await writeTransformedRoute(source);
  const run = await loadRequestTimeHandler([functionRoute], file);
  const { tracked } = await blockUntilSuspended(run('/about'));
  const mod = (await import(pathToFileURL(join(scratch, file)).href)) as {
    gate: { resolve?: (value: string) => void };
  };
  expect(typeof mod.gate.resolve).toEqual('function');
  mod.gate.resolve?.('recovered');
  const { status, html } = await tracked;
  expect(status).toEqual(500);
  expect(html).toContain('<h1>recovered</h1>');
  expect(html).not.toContain('[object Promise]');
});

test('production transform → 404 handler waits on the awaited seam', async () => {
  const source = PENDING_PAGE.replace(
    'export async function AboutPage()',
    'export async function MissingPage()',
  ).replace('definePage(AboutPage,', 'definePage(MissingPage,');
  const { file, code } = await writeTransformedRoute(source, '/proj/app/routes/missing.tsx');
  expect(code).toContain('__t(await pending())');
  const notFoundRoute: RouteEntry = {
    path: '/404',
    filePath: 'missing.tsx',
    type: 'page',
    varName: 'pageMissing',
    definePage: true,
    functionPage: 'MissingPage',
  };
  const desc = buildEntryDescriptor([notFoundRoute], { layout: false });
  const lines: string[] = [];
  renderNotFoundRoute(
    lines,
    desc.pageRoutes[0],
    desc.renderers,
    { title: 't', lang: 'en', headExtras: '', allowHeadExtrasScripts: false },
    false,
  );
  expect(lines.join('\n')).toContain('await __renderFunctionPageAwaited(');
  const harness = `
${HARNESS_RUNTIME}
import * as $pageMissing from './${file}';
let __notFound;
const app = { notFound(fn) { __notFound = fn; } };
function __requestScope(request) {
  const headers = {};
  return {
    header: (name, value) => { headers[name] = value; },
    get: () => undefined,
    req: { raw: request, path: new URL(request.url).pathname },
    env: {},
    html: (body, status) => new Response(body, { status: status || 200, headers }),
    redirect: (location, status) => new Response(null, { status: status || 302, headers: { Location: String(location) } }),
  };
}
function __mergeChannelHeaders(promise) { return promise; }
${lines.join('\n')}
export async function run() {
  const response = await __notFound(new Request('http://localhost/missing'));
  return { status: response.status, html: await response.text() };
}
`.replaceAll('import.meta.env.PROD', 'false');
  const harnessFile = join(scratch, `not-found-${serial++}.mjs`);
  await writeFile(harnessFile, harness);
  const mod = (await import(pathToFileURL(harnessFile).href)) as {
    run: () => Promise<{ status: number; html: string }>;
  };
  const { tracked } = await blockUntilSuspended(mod.run());
  const page = (await import(pathToFileURL(join(scratch, file)).href)) as {
    gate: { resolve?: (value: string) => void };
  };
  expect(typeof page.gate.resolve).toEqual('function');
  page.gate.resolve?.('missing-value');
  const { status, html } = await tracked;
  expect(status).toEqual(404);
  expect(html).toContain('<p>missing-value</p>');
  expect(html).not.toContain('[object Promise]');
});

test('a rejected async render reaches the handler with the original message', async () => {
  const source = [
    "import { definePage } from '@openelement/router';",
    "export function fail() { return Promise.reject(new Error('boom-origin')); }",
    'export async function AboutPage() {',
    '  return <p>{await fail()}</p>;',
    '}',
    'export default definePage(AboutPage);',
  ].join('\n');
  const { file } = await writeTransformedRoute(source);
  const run = await loadRequestTimeHandler([functionRoute], file);
  const { status, html } = await run('/about');
  expect(status).toEqual(500);
  expect(html).toContain('boom-origin');
  expect(html).not.toContain('[object Promise]');
  expect(html).not.toContain('<p>');
});

test('nested async components settle left to right before the parent HTML exists', async () => {
  const probe = [
    'export const order = [];',
    'export function mark(label) {',
    '  order.push("start:" + label);',
    '  return Promise.resolve(label).then((value) => {',
    '    order.push("end:" + value);',
    '    return value;',
    '  });',
    '}',
  ].join('\n');
  await writeFile(join(scratch, 'probe.mjs'), probe);
  const childSource = [
    "import { mark } from './probe.mjs';",
    'export async function Child(props: { n: string }) {',
    '  return <span>{await mark(props.n)}</span>;',
    '}',
  ].join('\n');
  const childCode = await productionTransform(childSource, '/proj/app/routes/child.tsx');
  expect(childCode).toContain('__t(await mark(props.n))');
  const childJs = ts.transpileModule(childCode, {
    fileName: '/proj/app/routes/child.tsx',
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  await writeFile(join(scratch, 'child.mjs'), childJs);
  const parentSource = [
    "import { definePage } from '@openelement/router';",
    "import { mark } from './probe.mjs';",
    "import { Child } from './child.tsx';",
    'export async function AboutPage() {',
    '  return <article>{await mark("a")}<Child n="b" /></article>;',
    '}',
    'export default definePage(AboutPage, { head: { title: "About" } });',
  ].join('\n');
  const parent = await productionTransform(parentSource, ROUTE_FILE, (specifier) =>
    specifier === './child.tsx' ? childSource : null,
  );
  expect(parent).toContain('await Child({');
  expect(parent).toContain('__t(await mark("a"))');
  const parentJs = ts
    .transpileModule(parent, {
      fileName: ROUTE_FILE,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace("from './child.tsx'", "from './child.mjs'");
  const file = `route-${serial++}.mjs`;
  await writeFile(join(scratch, file), parentJs);
  const run = await loadRequestTimeHandler([functionRoute], file);
  const { status, html } = await run('/about');
  const probeMod = (await import(pathToFileURL(join(scratch, 'probe.mjs')).href)) as {
    order: string[];
  };
  expect(status).toEqual(200);
  expect(html).toContain('<article>a<span>b</span></article>');
  expect(html).not.toContain('[object Promise]');
  expect(probeMod.order).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
});

test('the sync production transform still emits the original HTML through the awaited seam', async () => {
  const { file, code } = await writeTransformedRoute(FUNCTION_ROUTE_SOURCE);
  expect(code).toContain('export function AboutPage(props: { title: string })');
  expect(code).not.toContain('async function AboutPage');
  const run = await loadRequestTimeHandler([functionRoute], file);
  const { status, html } = await run('/about');
  expect(status).toEqual(200);
  expect(html).toContain('<h1>About</h1>');
  expect(html).toContain('class="about-page"');
});
