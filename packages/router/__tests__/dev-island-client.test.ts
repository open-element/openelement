/**
 * dev-island-client tests (#951).
 *
 * The dev-only plugin maps the browser-facing client entry URL to the
 * virtual client module before Vite resolves it as a file. The mapping must
 * survive the query strings browsers/Vite append on re-request (`?t=` after
 * HMR invalidation, `?import`).
 */

import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { pageClientCode, pageTextEdit } from '../src/vite/dev-page-hmr.ts';
import { devIslandClientPlugin } from '../src/vite/dev-island-client.ts';

type ResolveIdHook = (id: string) => unknown;

function makeResolveId(): ResolveIdHook {
  const plugin = devIslandClientPlugin({} as never, {} as never);
  return plugin.resolveId as unknown as ResolveIdHook;
}

test('dev-island-client resolveId maps the public client entry path', () => {
  const resolveId = makeResolveId();
  expect(resolveId('/client/islands/client.js')).toEqual('\0virtual:open-client-entry');
  expect(resolveId('/client/islands/other.js')).toEqual(null);
});

test('dev-island-client resolveId tolerates query strings on the entry URL', () => {
  const resolveId = makeResolveId();
  expect(resolveId('/client/islands/client.js?t=1723500000000')).toEqual(
    '\0virtual:open-client-entry',
  );
  expect(resolveId('/client/islands/client.js?import')).toEqual('\0virtual:open-client-entry');
});

test('the 404 template reloads arbitrary unmatched URLs', () => {
  const source = 'function Page(){return <h1>Missing</h1>}';
  const route = {
    path: '/404',
    type: 'page' as const,
    functionPage: 'Page',
    filePath: '404.tsx',
    varName: 'Page',
    source,
  };
  const next = source.replace('Missing', 'Lost');
  const file = ts.createSourceFile(route.filePath, next, ts.ScriptTarget.Latest, true);
  expect(pageTextEdit(route, { ...route, source: next }, file)).toBeUndefined();
  const home = { ...route, path: '/' };
  expect(pageTextEdit(home, { ...home, source: next }, file)?.to).toBe('Lost');
});

test('page edits follow fragments but never skip an early return or enter a custom host', () => {
  const edit = (body: string) => {
    const source = 'function Page(){' + body + '}';
    const route = {
      path: '/',
      type: 'page' as const,
      functionPage: 'Page',
      filePath: 'index.tsx',
      varName: 'Page',
      source,
    };
    const next = source.replace('Before', 'After');
    return pageTextEdit(
      route,
      { ...route, source: next },
      ts.createSourceFile(route.filePath, next, ts.ScriptTarget.Latest, true),
    );
  };
  const view = 'return <><main><><p>Before</p></></main></>';
  expect(edit('const x = 1;' + view)?.tags).toEqual(['p', 'main']);
  expect(edit('if (!ready) return null;' + view)).toBeUndefined();
  expect(edit('return <app-card><p>Before</p></app-card>')).toBeUndefined();
});

test.each([
  ['/%61bout', '/about', 'updated'],
  ['/中文 页面/', '/中文 页面', 'updated'],
  ['/other', '/about', 'original'],
  ['/one%2Ftwo', '/one/two', 'reload'],
  ['/%E0%A4', '/about', 'reload'],
])('the dev client matches %s under a non-root base', (url, path, expected) => {
  const node = { nodeType: 3, data: 'original' };
  const el = { localName: 'h1', childNodes: [node], firstChild: node, textContent: node.data };
  runInNewContext(pageClientCode.replaceAll('import.meta', 'meta'), {
    meta: {
      env: { BASE_URL: '/sub/' },
      hot: {
        on: (_event: string, handle: (edit: object) => void) =>
          handle({ path, tags: ['h1'], from: 'original', to: 'updated' }),
      },
    },
    location: {
      pathname: new URL('/sub' + url, 'http://localhost').pathname,
      reload() {
        node.data = 'reload';
      },
    },
    document: { getElementsByTagName: () => [el] },
  });
  expect(node.data).toBe(expected);
});
