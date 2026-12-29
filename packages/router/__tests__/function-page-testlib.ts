/** Shared route fixtures and generated-entry harness for function pages. */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, onTestFinished } from 'vitest';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { documentResponse } from '../src/vite/internal/server-runtime/wintercg.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderPageRoute } from '../src/vite/internal/ssg/entry-codegen.ts';
import { renderSsgSection } from '../src/vite/internal/ssg/entry-render-ssg.ts';
import { renderNotFoundRoute } from '../src/vite/internal/ssg/entry-not-found-codegen.ts';
import { compiledElementPlugin } from '@openelement/compiler';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { normalizePageSource } from '../src/vite/internal/page-source.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

export function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    throw error;
  }
  throw new Error('the call returned; a coded rejection was expected');
}

export function makeCompiledPageClass(tag: string): CustomElementConstructor {
  const Page = class {
    render() {}
  } as unknown as CustomElementConstructor;
  Object.defineProperty(Page, '__partProgram', {
    value: { version: 2, tag },
    writable: true,
    configurable: true,
  });
  return Page;
}

export const FACTS_FILE = '/proj/app/routes/about.tsx';

export const FUNCTION_ROUTE_SOURCE = [
  'export const loader = async () => ({ title: "About" });',
  'export const head = { title: "About" };',
  '',
  'export default function AboutPage(props: {',
  '  data: { title: string };',
  '  actionData: unknown;',
  '  params: Record<string, string>;',
  '  locale: string;',
  '}) {',
  '  const title = props.data.title;',
  '  return <main class="about-page"><h1>{title}</h1></main>;',
  '}',
].join('\n');

export async function scanOneRoute(fileName: string, source: string) {
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, fileName), source, 'utf8');
  const routes = await scanRoutes(dir);
  expect(routes).toHaveLength(1);
  return routes[0];
}

export const functionRoute: RouteEntry = {
  path: '/about',
  filePath: 'about.tsx',
  type: 'page',
  varName: 'pageAbout',
  pageDefinition: true,
  functionPage: 'AboutPage',
};

export const ROUTE_FILE = '/proj/app/routes/about.tsx';

export const XSS_ROUTE = [
  "export const loader = async () => ({ bio: '<script>alert(1)</script>' });",
  'export const head = { title: "Bio" };',
  '',
  'export default function BioPage(props: {',
  '  data: { bio: string };',
  '  actionData: unknown;',
  '  params: Record<string, string>;',
  '  locale: string;',
  '}) {',
  '  const bio = props.data.bio;',
  '  return <article class="bio"><p>{bio}</p></article>;',
  '}',
].join('\n');

export function productionTransform(
  source: string,
  id: string,
  resolve?: (specifier: string, importer: string) => string | null,
): Promise<string> {
  const plugin = compiledElementPlugin(
    resolve === undefined ? {} : { resolveServerComponentModule: resolve },
  );
  const transform = plugin.transform;
  if (typeof transform !== 'function') {
    throw new Error('compiledElementPlugin transform is not a function');
  }
  const normalized = normalizePageSource(source, id) ?? source;
  return Promise.resolve(
    transform.call(
      {
        error(message: unknown): never {
          throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
        },
      } as never,
      normalized,
      id,
    ),
  ).then((result) => {
    if (
      result === null ||
      result === undefined ||
      typeof result === 'string' ||
      !('code' in result)
    ) {
      throw new Error(`production transform did not emit a module for ${id}`);
    }
    return result.code;
  });
}

export async function blockUntilSuspended<T>(work: Promise<T>): Promise<{ tracked: Promise<T> }> {
  let settled = false;
  const tracked = work.then(
    (value) => {
      settled = true;
      return value;
    },
    (error: unknown) => {
      settled = true;
      throw error;
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  expect(settled).toEqual(false);
  return { tracked };
}

export const PENDING_PAGE = [
  'export const gate: { resolve?: (value: string) => void } = {};',
  'export function pending() {',
  '  return new Promise<string>((resolve) => {',
  '    gate.resolve = resolve;',
  '  });',
  '}',
  'export const loader = async () => ({});',
  'export const head = { title: "About" };',
  'export default async function AboutPage() {',
  '  return <p>{await pending()}</p>;',
  '}',
].join('\n');

// Use the shipped await and props runtime with minimal document wrappers.
const HARNESS_RUNTIME = `
import { renderFunctionPageAwaited as __renderFunctionPageAwaited, createPagePropsRuntime, pageDefinition as __pageDefinition, routeMeta as __routeMeta, readOpenElementRedirect as __readOpenElementRedirect, readOpenElementRedirectResponse as __readOpenElementRedirectResponse } from '@openelement/router/internal/server-runtime';
const __propsRuntime = createPagePropsRuntime({ dangerousKeys: new Set(['__proto__', 'constructor', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', 'hasOwnProperty']) });
const __pageProps = __propsRuntime.pageProps;
function wrapInDocument(content, opts) {
  return '<!DOCTYPE html><html lang="' + opts.lang + '"><head><title>' + opts.title + '</title></head><body>' + content + '</body></html>';
}
function createDocumentStyleResources() {
  const links = [];
  return { get links() { return links; }, add(urls) { for (const url of urls) if (!links.includes(url)) links.push(url); } };
}
function __resolvePageTag(routeModule, fallback) { return fallback; }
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

const REQUEST_SCOPE = `
import { createRequestScope as __requestScope } from '@openelement/router/internal/server-runtime';
import { documentStreamParts } from '@openelement/element/html';
function __mergeChannelHeaders(promise) { return promise; }
`;

/** Each suite gets its own module cache and bare package resolution. */
export function useFunctionPageHarness(defaultFile: string) {
  let scratch: string;
  let serial = 0;
  beforeAll(async () => {
    const repo = join(import.meta.dirname, '../../..');
    scratch = await mkdtemp(join(repo, 'node_modules/.oe-function-page-'));
    const scope = join(scratch, 'node_modules/@openelement');
    await mkdir(scope, { recursive: true });
    for (const name of ['router', 'element']) {
      await symlink(join(repo, 'packages', name), join(scope, name), 'dir');
    }
  });
  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });

  const modulePath = (file: string) => join(scratch, file);
  async function writeRoute(code: string, id: string): Promise<string> {
    const file = `route-${serial++}.mjs`;
    const js = ts.transpileModule(code, {
      fileName: id,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText;
    await writeFile(modulePath(file), js);
    return file;
  }

  async function writeTransformedRoute(source: string, id = defaultFile) {
    const code = await productionTransform(source, id);
    return { file: await writeRoute(code, id), code };
  }

  async function loadEntry(source: string) {
    const file = modulePath(`entry-${serial++}.mjs`);
    await writeFile(file, source.replaceAll('import.meta.env.PROD', 'false'));
    return import(pathToFileURL(file).href);
  }

  /** Load the request-time GET/error-boundary handler over a compiled module. */
  async function loadRequestTimeHandler(route: RouteEntry, routeModuleFile: string) {
    const desc = buildEntryDescriptor([route], { layout: false });
    const lines: string[] = [];

    renderPageRoute(
      lines,
      desc.pageRoutes[0],
      desc.renderers,
      {
        title: desc.document.title,
        lang: desc.document.lang,
        headExtras: desc.document.headExtras,
        allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
      },
      desc.isSSG,
    );
    const emitted = lines.join('\n');
    expect(emitted).toContain('let __content = await __renderFunctionPageAwaited(__page,');
    const harness = `
${HARNESS_RUNTIME}
import * as $${route.varName} from './${routeModuleFile}';
const __pageHandlers = { ${JSON.stringify(route.path)}: {} };
${REQUEST_SCOPE}
export async function run(__documentResponse, path) {
${emitted}
  const [handler] = __pageHandlers[path].GET;
  const response = await handler(new Request('http://localhost' + path), { params: {} });
  return { status: response.status, html: await response.text(), location: response.headers.get('location'), headers: response.headers };
}
`;
    const mod = (await loadEntry(harness)) as {
      run: (
        respond: typeof documentResponse,
        path: string,
      ) => Promise<{
        status: number;
        html: string;
        location: string | null;
        headers: Headers;
      }>;
    };
    return mod.run.bind(null, documentResponse);
  }

  /** Load the SSG renderRoute section over a compiled module. */
  async function loadSsgRenderRoute(route: RouteEntry, routeModuleFile: string) {
    const desc = buildEntryDescriptor([route], { ssg: true, layout: false });
    const section = renderSsgSection(desc);
    expect(section).toContain('content = await __renderFunctionPageAwaited(page, props);');
    const harness = `
const __headExtras = '';
${HARNESS_RUNTIME}
import * as $${route.varName} from './${routeModuleFile}';
${section}
`;
    const mod = (await loadEntry(harness)) as {
      renderRoute: (path: string) => Promise<{
        html: string;
        status?: number;
        redirect?: { location: string; status: number };
        errors: Array<{ code: string; phase: string; message: string; recoverable: boolean }>;
      }>;
    };
    return mod.renderRoute;
  }

  /** Load the styled-404 handler over a compiled module. */
  async function loadNotFoundHandler(route: RouteEntry, routeModuleFile: string) {
    const desc = buildEntryDescriptor([route], { layout: false });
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
import * as $${route.varName} from './${routeModuleFile}';
let __notFound;
const app = { notFound(fn) { __notFound = fn; } };
${REQUEST_SCOPE}
export async function run(__documentResponse) {
${lines.join('\n')}
  const response = await __notFound(new Request('http://localhost/missing'));
  return { status: response.status, html: await response.text(), location: response.headers.get('location'), headers: response.headers };
}
`;
    const mod = (await loadEntry(harness)) as {
      run: (respond: typeof documentResponse) => Promise<{
        status: number;
        html: string;
        location: string | null;
        headers: Headers;
      }>;
    };
    return mod.run.bind(null, documentResponse);
  }

  return {
    writeRoute,
    writeTransformedRoute,
    loadRequestTimeHandler,
    loadSsgRenderRoute,
    loadNotFoundHandler,
    modulePath,
  };
}
