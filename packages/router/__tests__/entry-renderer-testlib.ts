/**
 * Shared fixtures for the entry-renderer suites.
 *
 * Split out of `entry-renderer.test.ts` (Alpha18 wave 3b): the route tables and
 * the layout-runtime/page-module builders live here once; the four suites own
 * the assertions. Extracted verbatim.
 */

import { createLayoutRuntime } from '../src/vite/internal/server-runtime/document-runtime.ts';
import type { RouteEntry } from '@openelement/protocol/framework';

export const basicRoutes: RouteEntry[] = [
  { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
  { path: '/api/hello', filePath: 'api/hello.ts', type: 'api', varName: 'apiHello' },
];

export const withSpecialRoutes: RouteEntry[] = [
  { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
  { path: '/guide', filePath: 'guide/index.ts', type: 'page', varName: 'guideIndex' },
  {
    path: '/guide/getting-started',
    filePath: 'guide/getting-started.ts',
    type: 'page',
    varName: 'guideGettingStarted',
  },
  { path: '/api/data', filePath: 'api/data.ts', type: 'api', varName: 'apiData' },
  {
    path: '/_renderer',
    filePath: '_renderer.ts',
    type: 'special',
    special: 'renderer',
    varName: 'specialRenderer',
  },
  {
    path: '/guide/_renderer',
    filePath: 'guide/_renderer.ts',
    type: 'special',
    special: 'renderer',
    varName: 'guideRenderer',
  },
  {
    path: '/api/_middleware',
    filePath: 'api/_middleware.ts',
    type: 'special',
    special: 'middleware',
    varName: 'apiMiddleware',
  },
];

export function loadLayoutRuntime(layoutPlan: {
  default: unknown;
  layouts: Record<string, unknown>;
}) {
  const ssrCalls: Array<{
    tag: string;
    props: Record<string, unknown>;
    route: string;
    documentStyles?: unknown;
  }> = [];
  const runtime = createLayoutRuntime({
    ssr: (tag, props, sourceInfo) => {
      ssrCalls.push({
        tag,
        props: props ?? {},
        route: sourceInfo?.route ?? '',
        documentStyles: sourceInfo?.documentStyles,
      });
      return '<shell>' + tag + '</shell>';
    },
    trustedHtml: (html) => ({ html }),
    layoutPlan: layoutPlan as never,
    locales: ['en'],
    navSections: [],
    headerNav: [],
    defaultLocale: 'en',
  });
  return { runtime, ssrCalls };
}

export function pageModule(layout: string | false | undefined): unknown {
  return {
    default: {
      openElementPage: layout === undefined ? {} : { route: { layout } },
    },
  };
}
