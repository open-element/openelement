import { VIRTUAL_RUNTIME_SPECIFIERS } from '../src/vite/internal/runtime-module-path.ts';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import { generateClientEntry } from '../src/vite/internal/ssg/entry-client-codegen.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';

const routes: RouteEntry[] = [
  {
    path: '/',
    filePath: 'index.ts',
    type: 'page',
    varName: 'pageIndex',
  },
];

test.each([false, true])('page imports follow the emitted handlers (ssg=%s)', (ssg) => {
  const api: RouteEntry = { path: '/api', filePath: 'api.ts', type: 'api', varName: 'api' };
  const middleware: RouteEntry = {
    path: '/_middleware',
    filePath: '_middleware.ts',
    type: 'special',
    special: 'middleware',
    varName: 'middleware',
  };
  for (const input of [[], [api], [middleware], [api, middleware]]) {
    const code = renderEntry(buildEntryDescriptor(input, { ssg }));
    expect(code).not.toContain("from '@openelement/element'");
    expect(code).not.toContain("from '@openelement/router/internal/document'");
    expect(code).not.toContain('__actionFetchHeader');
    expect(code).not.toContain('__isOpenElementRedirect');
    expect(code).not.toContain('__pageHandlers');
    if (input.includes(api)) expect(code).toContain('__apiRouteRecords.push(');
    if (input.includes(middleware)) expect(code).toContain('app.use("/*", $middleware.default)');
  }
  const mixed = renderEntry(buildEntryDescriptor([api, ...routes], { ssg }));
  expect(mixed).toContain("from '@openelement/element'");
  expect(mixed).toContain("from '@openelement/router/internal/document'");
  expect(mixed).toContain('__pageHandlers["/"].GET');
  expect(mixed).toContain('__apiRouteRecords.push(');
});

test('native selection keeps the document and island wiring on their runtime boundaries', () => {
  const descriptor = buildEntryDescriptor(routes, { renderer: 'native' });
  const server = renderEntry(descriptor);
  const client = generateClientEntry(
    [
      {
        tagName: 'x-probe',
        modulePath: '/app/islands/x.ts',
        strategy: 'load',
        ssr: true,
        dsd: true,
      },
    ],
    { renderer: 'native' },
  );
  expect(server).toContain('...__clientDocumentResources(content)');
  expect(server).toContain('__locales.length > 0 ? __localeFromPath');
  expect(client).toContain('__installPreHydrationCapture(document, __tags);');
  expect(client).toContain(VIRTUAL_RUNTIME_SPECIFIERS.documentServices);
  expect(client).toContain('return import("/app/islands/x.ts")');
  expect(client).not.toContain(process.cwd());
  expect(descriptor.imports.some((entry) => entry.from === '@openelement/element')).toEqual(true);
  expect(server).toContain("mode: 'native',");
  expect(renderEntry(buildEntryDescriptor(routes, {}))).toBe(server);
});

test.each([
  ['lit', "renderer 'lit' is retired"],
  ['future', "renderer must be 'native'"],
])('both entry boundaries reject renderer %s', (value, message) => {
  // Model untyped config and a descriptor supplied directly to the emitter.
  const renderer = value as 'native';
  assertThrowsIncludes(() => buildEntryDescriptor(routes, { renderer }), Error, message);
  const descriptor = buildEntryDescriptor(routes, {});
  assertThrowsIncludes(() => renderEntry({ ...descriptor, renderer }), Error, message);
});
