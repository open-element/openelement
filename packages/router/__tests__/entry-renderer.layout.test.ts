/**
 * Layout composition rows: the compiled serializer host, the document style
 * collection and named/default layout selection.
 *
 * Split from `entry-renderer.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged, so the registered ids are unchanged);
 * shared fixtures live in `entry-renderer-testlib.ts`.
 */

import { expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { routeMeta } from '../src/internal/page-render.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import { basicRoutes, loadLayoutRuntime, pageModule } from './entry-renderer-testlib.ts';

test('renderEntry: layout composes the page host through the compiled serializer', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    layout: { tagName: 'open-layout', import: '@acme/components/open-layout', props: {} },
  });
  const code = renderEntry(desc);

  // The shell composition is typed runtime code; the entry pins the plan data
  // in the factory config and the factory binds the runtime (ADR-0160 rule a,
  // #1470 block e — the wiring line moved into createGeneratedApp).
  expect(code).toContain('"tagName": "open-layout"');
  expect(code).toContain('import * as __layout_0 from "@acme/components/open-layout";');
  expect(code).toContain('layoutPlan: {');
  // The slot claim contract stays pinned on the shipped runtime: the shell
  // renders through the page renderer with the content as trusted slot HTML.
  const { runtime, ssrCalls } = loadLayoutRuntime({
    default: { tagName: 'open-layout', props: { brand: 'acme' } },
    layouts: {},
  });
  const composed = runtime.renderLayout('<page></page>', '/guide');
  expect(composed).toEqual('<shell>open-layout</shell>');
  expect(ssrCalls).toEqual([
    {
      tag: 'open-layout',
      props: {
        currentPath: '/guide',
        locale: 'en',
        locales: ['en'],
        navItems: [],
        headerNav: [],
        homeHref: '/',
        home: undefined,
        routeMeta: {},
        brand: 'acme',
      },
      route: '/guide',
      // No collection passed: the layout render still runs (an unresolved sink
      // is the caller's choice), it simply declares nothing.
      documentStyles: undefined,
    },
  ]);
  expect(code.includes('layoutHtml.slice')).toBeFalsy();
});

test('renderLayout: the layout render reports into the document style collection (alpha15 Q-CI)', () => {
  // The layout is a light-root component like any page component (S-C1.2):
  // its external sheets can only reach the browser through the document head,
  // so the per-render collection must be forwarded into the layout's own
  // __ssr call. Dropping the sink shipped the layout unstyled — the desktop
  // docs sidebar stopped collapsing at mobile widths and the hero media sat
  // below the fold (alpha15 Q-CI Site E2E failures C/D).
  const { runtime, ssrCalls } = loadLayoutRuntime({
    default: { tagName: 'open-layout', props: {} },
    layouts: {},
  });
  const sink = { add() {} };
  runtime.renderLayout('<page></page>', '/guide', { documentStyles: sink });
  expect(ssrCalls).toHaveLength(1);
  expect(ssrCalls[0]?.documentStyles).toBe(sink);
});

test('renderEntry: unconfigured layout defaults to false (no import)', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  expect(code.includes('import "@acme/components/open-layout";')).toBeFalsy();
  expect(code).toContain('"default": false');
  // An unresolved shell returns route content unchanged (shipped runtime).
  const { runtime, ssrCalls } = loadLayoutRuntime({ default: false, layouts: {} });
  expect(runtime.renderLayout('<page></page>', '/')).toEqual('<page></page>');
  expect(ssrCalls).toEqual([]);
});

test('renderEntry: layout false renders route content without default layout import', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true, layout: false });
  const code = renderEntry(desc);

  expect(code.includes('import "@acme/components/open-layout";')).toBeFalsy();
  expect(code).toContain('"default": false');
  const { runtime, ssrCalls } = loadLayoutRuntime({ default: false, layouts: {} });
  expect(runtime.renderLayout('<page></page>', '/')).toEqual('<page></page>');
  expect(ssrCalls).toEqual([]);
});

test('renderEntry: every emitted __renderLayout call forwards the document style collection (alpha15 Q-CI)', () => {
  // The layout's light-root sheets are declared by the document head, and the
  // head is serialized from the render's collection (S-C1.2). Every emitted
  // call site — SSG success/error boundary, request-time success/error, and
  // the styled-404 fallback — must hand the layout render the same collection
  // the page render reports into.
  const routes: RouteEntry[] = [
    { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
    { path: '/404', filePath: '404.tsx', type: 'page', varName: 'page404' },
    {
      path: '/_error',
      filePath: '_error.tsx',
      type: 'special',
      special: 'error',
      varName: 'Special_error_root',
    },
  ];
  const requestTime = renderEntry(buildEntryDescriptor(routes));
  const staticSite = renderEntry(
    buildEntryDescriptor(routes, {
      ssg: true,
      layout: { tagName: 'open-layout', import: '@acme/components/open-layout' },
    }),
  );

  for (const code of [requestTime, staticSite]) {
    const calls = code.split('__renderLayout(').slice(1);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(
        call.slice(0, 200),
        '__renderLayout must forward documentStyles: __documentStyles',
      ).toContain('documentStyles: __documentStyles');
    }
  }
  expect(staticSite).toContain(
    'content = __renderLayout(content, routePath, { locale, routeMeta, documentStyles: __documentStyles });',
  );
  expect(requestTime).toContain(
    '__renderLayout(__content, c.req.path || "/", { routeMeta: __routeMetaValue, documentStyles: __documentStyles })',
  );
  expect(requestTime).toContain(
    '__renderLayout(__errorHtml, c.req.path || "/", { routeMeta: __routeMetaValue, documentStyles: __documentStyles })',
  );
  expect(requestTime).toContain(
    '__renderLayout(__content, c.req.path || "/404", { routeMeta: __routeMetaValue, documentStyles: __documentStyles })',
  );
});

test('renderEntry: custom layout import and props are generated from config', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    layout: {
      tagName: 'blog-layout',
      import: './app/components/blog-layout.tsx',
      props: { siteName: 'Field Notes' },
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('import * as __layout_0 from "/app/components/blog-layout.tsx";');
  expect(code).toContain('"tagName": "blog-layout"');
  expect(code).toContain('"siteName": "Field Notes"');
});

test('renderEntry: route meta layout can select named layouts', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    layouts: {
      default: false,
      post: {
        tagName: 'post-layout',
        import: './app/components/post-layout.tsx',
      },
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('import * as __layout_0 from "/app/components/post-layout.tsx";');
  // The named-layout lookup lives in the typed layout runtime; the entry
  // pins the plan data in the factory config (ADR-0160 rule a, #1470 block e).
  expect(code).toContain('"post-layout"');
  expect(code).toContain('layoutPlan: {');
  expect(code).toContain('module: $pageIndex');
});

test('routeMeta surfaces route.layout and resolveLayout selects the named layout', () => {
  const defaultLayout = { tagName: 'main-shell' };
  const postShell = { tagName: 'post-layout' };
  const { runtime } = loadLayoutRuntime({
    default: defaultLayout,
    layouts: { post: postShell },
  });
  const meta = routeMeta(pageModule('post'));
  expect(meta.layout).toEqual('post');
  expect(runtime.resolveLayout(meta)).toEqual({ tagName: 'post-layout' });
});

test('resolveLayout: layout false disables the layout, unknown names fall back to default', () => {
  const defaultLayout = { tagName: 'main-shell' };
  const { runtime } = loadLayoutRuntime({
    default: defaultLayout,
    layouts: { post: { tagName: 'post-layout' } },
  });
  expect(runtime.resolveLayout(routeMeta(pageModule(false)))).toEqual(false);
  expect(runtime.resolveLayout(routeMeta(pageModule('no-such-layout')))).toEqual({
    tagName: 'main-shell',
  });
  // Unset layout: no layout key in the meta, default shell applies.
  const meta = routeMeta(pageModule(undefined));
  expect('layout' in meta).toEqual(false);
  expect(runtime.resolveLayout(meta)).toEqual({ tagName: 'main-shell' });
});
