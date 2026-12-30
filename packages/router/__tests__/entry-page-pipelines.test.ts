/**
 * Entry page-pipeline convergence (S3-05).
 *
 * The generated entry used to carry THREE hand-written page pipelines — the
 * request-time page/action handler, the styled /404 handler and the SSG
 * renderRoute — each spelling its own load context, render fork, renderer wrap
 * and layout wrap. They drifted: the styled 404 dropped the
 * `generatedPageRoot` channel, so a generated-element /404 page rendered
 * without the page-root marker. These rows pin the convergence:
 *
 * 1. the ONE render emission (`pageRenderLines`) is used by every pipeline;
 * 2. the styled 404 carries the same build-time render shape (server function
 *    arm + generated-page-root channel) as the page/action handler;
 * 3. no pipeline keeps its own hand-written render fork.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { PageRouteDecl } from '@openelement/protocol/ssg';
import { renderNotFoundRoute } from '../src/vite/internal/ssg/entry-not-found-codegen.ts';
import {
  documentWrapOptionsLines,
  pageRenderLines,
  pageRenderShapeOf,
} from '../src/vite/internal/ssg/entry-route-helpers.ts';

const DOC_CONFIG = { title: 't', lang: 'en', headExtras: '', allowHeadExtrasScripts: false };

function pageRoute(overrides: Partial<PageRouteDecl> = {}): PageRouteDecl {
  return {
    path: '/404',
    filePath: '404.tsx',
    type: 'page',
    varName: 'page404',
    tagName: 'not-found-page',
    ...overrides,
  } as PageRouteDecl;
}

function render404(route: PageRouteDecl): string {
  const lines: string[] = [];
  renderNotFoundRoute(lines, route, [], DOC_CONFIG, false);
  return lines.join('\n');
}

test('static chrome head scripts emit but do not feed the client island scanner', () => {
  const wrap = (allowHeadExtrasScripts: boolean, headExtrasMayInjectIslands: boolean) =>
    documentWrapOptionsLines({
      contentExpr: 'content',
      titleExpr: '"t"',
      langExpr: '"en"',
      headExtrasExpr: '__routeHeadExtras',
      allowHeadExtrasScripts,
      headExtrasMayInjectIslands,
    }).join('\n');
  const staticChrome = wrap(true, false);
  expect(staticChrome).toContain('allowHeadExtrasScripts: true,');
  expect(staticChrome).toContain('...__clientDocumentResources(content),');
  expect(staticChrome).not.toContain('__clientDocumentResources(content, __routeHeadExtras)');
  const dynamic = wrap(true, true);
  expect(dynamic).toContain('...__clientDocumentResources(content, __routeHeadExtras),');
});

test('pageRenderShapeOf reads the SAME carried page-kind fact every channel uses', () => {
  expect(pageRenderShapeOf(pageRoute())).toEqual({
    functionPage: false,
    generatedElementPage: false,
  });
  expect(pageRenderShapeOf(pageRoute({ functionPage: 'MissingPage' }))).toEqual({
    functionPage: true,
    generatedElementPage: false,
  });
  expect(pageRenderShapeOf(pageRoute({ pageKind: 'generated-element-page' }))).toEqual({
    functionPage: false,
    generatedElementPage: true,
  });
  expect(pageRenderShapeOf(pageRoute({ pageKind: 'function-page' }))).toEqual({
    functionPage: true,
    generatedElementPage: false,
  });
});

test('pageRenderLines emits the request-time shape with and without the page-root channel', () => {
  const base = {
    indent: '    ',
    binding: 'let' as const,
    name: '__content',
    pageExpr: '__page',
    tagExpr: '__tag',
    propsExpr: '__pageProps(page404, __pageContext)',
    routeExpr: '"/404"',
  };
  expect(
    pageRenderLines({
      ...base,
      shape: { functionPage: false, generatedElementPage: false },
      generatedElementPage: false,
    }),
  ).toEqual([
    '    let __content = __ssr(__tag, __pageProps(page404, __pageContext), { route: "/404", documentStyles: __documentStyles });',
  ]);
  expect(
    pageRenderLines({
      ...base,
      shape: { functionPage: false, generatedElementPage: true },
      generatedElementPage: true,
    }),
  ).toEqual([
    '    let __content = __ssr(__tag, __pageProps(page404, __pageContext), { route: "/404", documentStyles: __documentStyles, generatedPageRoot: true });',
  ]);
  expect(
    pageRenderLines({
      ...base,
      shape: { functionPage: true, generatedElementPage: false },
      generatedElementPage: false,
    }),
  ).toEqual([
    '    let __content = await __renderFunctionPageAwaited(__page, __pageProps(page404, __pageContext));',
  ]);
});

test('the styled 404 carries the generated-page-root channel (the drifted copy)', () => {
  // A generated-element /404 page renders through __ssr with the page-root
  // marker; before the convergence this pipeline emitted no channel, so morph
  // treated the page root as an ordinary island.
  const generated = render404(pageRoute({ pageKind: 'generated-element-page' }));
  expect(generated).toContain(
    '__ssr(__tag, __pageProps(page404, __pageContext), { route: "/404", documentStyles: __documentStyles, generatedPageRoot: true })',
  );
  // A generated-element page the WASM/class lane does not own emits nothing.
  const classPage = render404(pageRoute());
  expect(classPage).toContain('__ssr(__tag, __pageProps(page404, __pageContext)');
  expect(classPage).not.toContain('generatedPageRoot');
  // The server function page arm is unchanged.
  expect(render404(pageRoute({ pageKind: 'function-page' }))).toContain(
    'await __renderFunctionPageAwaited(__page, __pageProps(page404, __pageContext))',
  );
});

test('every page pipeline uses the ONE shared render emission (no hand-written fork)', () => {
  const ssgDir = new URL('../src/vite/internal/ssg/', import.meta.url);
  const pipelines = [
    'entry-codegen.ts',
    'entry-not-found-codegen.ts',
    'entry-render-ssg.ts',
  ] as const;
  for (const file of pipelines) {
    const source = readFileSync(new URL(file, ssgDir), 'utf8');
    expect(source.includes('pageRenderLines'), `${file} imports the shared emission`).toBe(true);
    expect(
      source.includes('__renderFunctionPageAwaited('),
      `${file} hand-writes the function-page render fork`,
    ).toBe(false);
    expect(source.includes('__ssr('), `${file} hand-writes the compiled render call`).toBe(false);
  }
});
