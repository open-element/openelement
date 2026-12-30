import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { createDocumentStyleResources, wrapInDocument } from '@openelement/element/html';
import { resolvePageDocument } from '../src/document.ts';
import { localeFromPath } from '../src/internal/page-render.ts';
import {
  documentWrapOptionsLines,
  requestTimePageContextLines,
} from '../src/vite/internal/ssg/entry-route-helpers.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/index.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

const sampleRoutes: RouteEntry[] = [
  { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
  { path: '/about', filePath: 'about.ts', type: 'page', varName: 'pageAbout' },
  { path: '/api/hello', filePath: 'api/hello.ts', type: 'api', varName: 'apiHello' },
];

test('buildEntryDescriptor: function CORS origin fails with a migration error (Alpha.1)', () => {
  const originFn = (origin: string) => (origin.endsWith('.example.com') ? origin : '');
  assertThrowsIncludes(
    () =>
      buildEntryDescriptor(sampleRoutes, {
        middleware: { corsOrigin: originFn as never },
      }),
    Error,
    'middleware.corsOrigin no longer accepts a function',
  );
});

test('buildEntryDescriptor: corsOrigin and corsOriginModule are mutually exclusive', () => {
  assertThrowsIncludes(
    () =>
      buildEntryDescriptor(sampleRoutes, {
        middleware: {
          corsOrigin: 'https://example.com',
          corsOriginModule: './app/cors-origin.ts',
        },
      }),
    Error,
    'mutually exclusive',
  );
});

test('buildEntryDescriptor: middleware.use rejects function values with a migration error (#858)', () => {
  const fn = (_request: Request, next: () => Promise<Response>) => next();
  assertThrowsIncludes(
    () =>
      buildEntryDescriptor(sampleRoutes, {
        middleware: { use: [fn as never] },
      }),
    Error,
    'middleware.use[0] must be a module path (string)',
  );
});

test('buildEntryDescriptor: head scripts carry their island-injection permission', () => {
  const staticChrome = buildEntryDescriptor(sampleRoutes, {
    headExtras: '<script src="/preference.js"></script>',
    allowHeadExtrasScripts: true,
    headExtrasMayInjectIslands: false,
  });
  expect(staticChrome.document).toMatchObject({
    allowHeadExtrasScripts: true,
    headExtrasMayInjectIslands: false,
  });
  // Callers that only state the script serialization opt-in keep the
  // conservative full-catalogue decision.
  const conservative = buildEntryDescriptor(sampleRoutes, {
    headExtras: '<script src="/late.js"></script>',
    allowHeadExtrasScripts: true,
  });
  expect(conservative.document.headExtrasMayInjectIslands).toBe(true);
  const noScripts = buildEntryDescriptor(sampleRoutes, {});
  expect(noScripts.document.headExtrasMayInjectIslands).toBe(false);
});

test('the SSR entry uses the scanned path of a nested island', () => {
  const descriptor = buildEntryDescriptor(sampleRoutes, {
    islandTagNames: ['posts-index'],
    islandFiles: ['posts/index.ts'],
    islandsDir: 'app/components',
  });
  expect(descriptor.islands[0]?.modulePath).toBe('/app/components/posts/index.ts');
});

/** Execute the emitted request-time page-context + document-wrap lines. */
function evaluateGeneratedDocumentLanguage(options: {
  locales: string[];
  defaultLocale?: string;
  configLang: string;
  requestPath: string;
}): { docLang: string | undefined; html: string } {
  const lines: string[] = [
    'const __params = {};',
    'const __routeMetaValue = {};',
    'const __routeContext = {};',
    'const __page = {};',
    'const __clientDocumentResources = () => ({ scripts: [] });',
  ];
  requestTimePageContextLines(lines, {
    dataExpr: 'undefined',
    actionDataExpr: 'undefined',
    indent: '',
  });
  lines.push('const __html = wrapInDocument("<p>page</p>", {');
  for (const optionLine of documentWrapOptionsLines({
    titleExpr: '__doc.title || "Probe"',
    langExpr: `__doc.lang || ${JSON.stringify(options.configLang)}`,
    headExtrasExpr: '""',
    allowHeadExtrasScripts: false,
  })) {
    lines.push(`  ${optionLine}`);
  }
  lines.push('});');
  lines.push('return { docLang: __doc.lang, html: __html };');
  const run = new Function(
    'c',
    '__locales',
    '__getDefaultLocale',
    '__localeFromPath',
    '__resolvePageDocument',
    'wrapInDocument',
    'createDocumentStyleResources',
    lines.join('\n'),
  ) as (...args: unknown[]) => { docLang: string | undefined; html: string };
  return run(
    { req: { path: options.requestPath, raw: undefined } },
    options.locales,
    () => options.defaultLocale ?? 'en',
    localeFromPath,
    resolvePageDocument,
    wrapInDocument,
    createDocumentStyleResources,
  );
}

test('generated request-time document: no i18n keeps the resolved lang undefined, so head.lang wins', () => {
  const { docLang, html } = evaluateGeneratedDocumentLanguage({
    locales: [],
    configLang: 'fr',
    requestPath: '/tasks',
  });
  expect(docLang).toEqual(undefined);
  expect(html).toContain('<html lang="fr">');
});

test('generated request-time document: an i18n locale overrides head.lang', () => {
  // Prefixed path: the declared locale is derived and becomes the language.
  const prefixed = evaluateGeneratedDocumentLanguage({
    locales: ['en', 'zh'],
    defaultLocale: 'en',
    configLang: 'fr',
    requestPath: '/zh/tasks',
  });
  expect(prefixed.docLang).toEqual('zh');
  expect(prefixed.html).toContain('<html lang="zh">');

  // Unprefixed path: the default locale is derived, so it also overrides.
  const unprefixed = evaluateGeneratedDocumentLanguage({
    locales: ['en', 'zh'],
    defaultLocale: 'en',
    configLang: 'fr',
    requestPath: '/tasks',
  });
  expect(unprefixed.docLang).toEqual('en');
  expect(unprefixed.html).toContain('<html lang="en">');
});
