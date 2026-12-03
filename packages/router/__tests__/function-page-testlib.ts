/**
 * Shared pure fixtures for the function-page suites.
 *
 * Split out of `function-page.test.ts` (Alpha18 wave 3b): the route facts,
 * scanner/transform helpers and page-class builders live here once. The
 * scratch-dir state and its stateful loaders stay in the original suite, which
 * owns the request-time and awaited-seam tests. Extracted verbatim.
 */

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { compiledElementPlugin } from '@openelement/compiler';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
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
  "import { definePage } from '@openelement/router';",
  '',
  'export const loader = async () => ({ title: "About" });',
  '',
  'export function AboutPage(props: { title: string }) {',
  '  return <main class="about-page"><h1>{props.title}</h1></main>;',
  '}',
  '',
  'export default definePage(AboutPage, { head: { title: "About" } });',
].join('\n');

export async function scanOneRoute(fileName: string, source: string) {
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-'));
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
  definePage: true,
  functionPage: 'AboutPage',
};

export const ROUTE_FILE = '/proj/app/routes/about.tsx';

export const XSS_ROUTE = [
  "import { definePage } from '@openelement/router';",
  '',
  "export const loader = async () => ({ bio: '<script>alert(1)</script>' });",
  '',
  'export function BioPage(props: { bio: string }) {',
  '  return <article class="bio"><p>{props.bio}</p></article>;',
  '}',
  '',
  'export default definePage(BioPage, { head: { title: "Bio" } });',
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
  return Promise.resolve(
    transform.call(
      {
        error(message: unknown): never {
          throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
        },
      } as never,
      source,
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
  "import { definePage } from '@openelement/router';",
  'export const gate: { resolve?: (value: string) => void } = {};',
  'export function pending() {',
  '  return new Promise<string>((resolve) => {',
  '    gate.resolve = resolve;',
  '  });',
  '}',
  'export const loader = async () => ({});',
  'export async function AboutPage() {',
  '  return <p>{await pending()}</p>;',
  '}',
  'export default definePage(AboutPage, { head: { title: "About" } });',
].join('\n');
