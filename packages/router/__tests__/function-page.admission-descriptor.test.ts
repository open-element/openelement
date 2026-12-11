/**
 * definePage/pageComponentName admission, descriptor and entry-wiring rows.
 *
 * Split from `function-page.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); pure fixtures live in
 * `function-page-testlib.ts`.
 */

import { expect, test } from 'vitest';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { definePage } from '../src/index.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { renderPageRoute } from '../src/vite/internal/ssg/entry-codegen.ts';
import { renderEntry } from '../src/vite/internal/ssg/entry-orchestrator.ts';
import {
  FACTS_FILE,
  FUNCTION_ROUTE_SOURCE,
  functionRoute,
  makeCompiledPageClass,
  scanOneRoute,
} from './function-page-testlib.ts';

test('definePage admits an arrow component as a function page (kind function-page, render: first)', () => {
  const render = (props: Record<string, unknown>) => `<p>${String(props.title ?? '')}</p>`;
  const page = definePage(render as unknown as never);
  const descriptor = (page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('function-page');
  expect(descriptor.render).toEqual(render);
  expect(descriptor.renderIntent).toEqual({ mode: 'static' });
});

test('definePage admits a plain function declaration as a function page', () => {
  function Page(props: Record<string, unknown>) {
    return `<p>${String(props.title ?? '')}</p>`;
  }
  const page = definePage(Page as unknown as never);
  const descriptor = (page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('function-page');
  expect(descriptor.render).toEqual(Page);
  // The descriptor rides the function itself — the module default export.
  expect(page).toEqual(Page);
});

test('a compiled page class (real ES class) stays on the class branch (kind page)', () => {
  const Page = makeCompiledPageClass('about-page');
  const page = definePage(Page);
  const descriptor = (page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('page');
  expect(descriptor.render).toEqual(undefined);
});

test('a plain (uncompiled) ES class stays on the class branch — the existing contract', () => {
  class HandwrittenPage {}
  const page = definePage(HandwrittenPage as unknown as CustomElementConstructor);
  const descriptor = (page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('page');
});

test('a non-function first argument reports both supported component forms', () => {
  assertThrowsIncludes(
    // @ts-expect-error — exercising the runtime contract
    () => definePage({}),
    Error,
    'requires the compiled page element class or a server function',
  );
  assertThrowsIncludes(
    // @ts-expect-error — exercising the runtime contract
    () => definePage(42),
    Error,
    'never definePage(HomePage(), …)',
  );
});

test('function pages validate the descriptor projectors like class pages', () => {
  const render = (props: Record<string, unknown>) => String(props.title ?? '');
  assertThrowsIncludes(
    () => definePage(render as unknown as never, { props: 'nope' as never }),
    Error,
    'props must be a projector function',
  );
  assertThrowsIncludes(
    () => definePage(render as unknown as never, { renderIntent: { mode: 'dynmaic' as never } }),
    Error,
    "renderIntent.mode must be 'static' or 'dynamic'",
  );
  // Unknown descriptor fields stay rejected on the function branch too.
  assertThrowsIncludes(
    () => definePage(render as unknown as never, { render: () => null } as never),
    Error,
    'top-level "render"',
  );
});

test('all page shapes reject the retired renderIntent.stream channel at authoring time', () => {
  const render = (props: Record<string, unknown>) => String(props.title ?? '');
  assertThrowsIncludes(
    () =>
      definePage(render as unknown as never, {
        renderIntent: { mode: 'dynamic', stream: { defer: ['first'] } },
      }),
    Error,
    'renderIntent.stream is not supported on page routes',
  );
  const Page = makeCompiledPageClass('stream-page');
  assertThrowsIncludes(
    () => definePage(Page, { renderIntent: { mode: 'dynamic', stream: { defer: ['first'] } } }),
    Error,
    'renderIntent.stream is not supported on page routes',
  );
});

test('pageComponentName records the definePage default-export first argument', () => {
  const source = [
    "import { definePage } from '@openelement/router';",
    'export function AboutPage(props: { title: string }) { return <main>{props.title}</main>; }',
    'export default definePage(AboutPage);',
  ].join('\n');
  const facts = analyzeModuleSemantics(source, FACTS_FILE, {
    vocabulary: ROUTER_MODULE_VOCABULARY,
  });
  expect(facts.definePage).toEqual(true);
  expect(facts.pageComponentName).toEqual('AboutPage');
  expect(facts.serverFunctionComponents).toEqual(['AboutPage']);
});

test('pageComponentName is order-independent: the default export may precede the declaration', () => {
  const source = [
    "import { definePage } from '@openelement/router';",
    'export default definePage(AboutPage);',
    'export function AboutPage(props: { title: string }) { return <main>{props.title}</main>; }',
  ].join('\n');
  const facts = analyzeModuleSemantics(source, FACTS_FILE, {
    vocabulary: ROUTER_MODULE_VOCABULARY,
  });
  expect(facts.pageComponentName).toEqual('AboutPage');
  expect(facts.serverFunctionComponents).toEqual(['AboutPage']);
});

test('pageComponentName is spread-conditional: absent for class pages and plain modules', () => {
  const classPage = [
    "import { definePage } from '@openelement/router';",
    'export default definePage(HomePage);',
  ].join('\n');
  expect(
    analyzeModuleSemantics(classPage, FACTS_FILE, { vocabulary: ROUTER_MODULE_VOCABULARY })
      .pageComponentName,
  ).toEqual(undefined);
  expect(analyzeModuleSemantics('export const x = 1;', FACTS_FILE).pageComponentName).toEqual(
    undefined,
  );
});

test('the scanner admits export default definePage(ExportedComponent) as a function page', async () => {
  const route = await scanOneRoute('about.tsx', FUNCTION_ROUTE_SOURCE);
  expect(route.functionPage).toEqual('AboutPage');
  expect(route.definePage).toEqual(true);
});

test('an inline-arrow definePage argument is never admitted (no runtime JSX escape)', async () => {
  const route = await scanOneRoute(
    'about.tsx',
    [
      "import { definePage } from '@openelement/router';",
      'export default definePage((props) => <main>{props.title}</main>);',
    ].join('\n'),
  );
  expect(route.functionPage).toEqual(undefined);
});

test('an unexported component argument is never admitted', async () => {
  const route = await scanOneRoute(
    'about.tsx',
    [
      "import { definePage } from '@openelement/router';",
      'function Local(props: { title: string }) { return <main>{props.title}</main>; }',
      'export default definePage(Local);',
    ].join('\n'),
  );
  expect(route.functionPage).toEqual(undefined);
});

test('a definePage route over an imported class keeps its class-page shape', async () => {
  const route = await scanOneRoute(
    'about.tsx',
    [
      "import { definePage } from '@openelement/router';",
      "import { AboutPage } from '../components/about-page.tsx';",
      'export default definePage(AboutPage, { head: { title: "About" } });',
    ].join('\n'),
  );
  expect(route.functionPage).toEqual(undefined);
  expect(route.definePage).toEqual(true);
});

test('buildEntryDescriptor carries functionPage into the page route declaration', () => {
  const desc = buildEntryDescriptor([functionRoute], { ssg: true });
  expect(desc.pageRoutes[0].functionPage).toEqual('AboutPage');
});

test('the generated entry registers nothing for a function page (zero element classes)', () => {
  const entry = renderEntry(buildEntryDescriptor([functionRoute], { ssg: true }));
  expect(entry).not.toContain('__registerSsrComponent(__resolvePageTag($pageAbout)');
  // The handler renders through the descriptor render via the one runtime seam.
  expect(entry).toContain('renderFunctionPageAwaited as __renderFunctionPageAwaited');
  expect(entry).toContain('await __renderFunctionPageAwaited(__page,');
  expect(entry).not.toContain('renderFunctionPage as __renderFunctionPage');
});

test('the function-page GET handler emits no __ssr call for its route', () => {
  const desc = buildEntryDescriptor([functionRoute], {});
  const lines: string[] = [];
  renderPageRoute(
    lines,
    desc.pageRoutes[0],
    desc.renderers,
    { title: 't', lang: 'en', headExtras: '', allowHeadExtrasScripts: false },
    false,
  );
  const handler = lines.join('\n');
  expect(handler).toContain('await __renderFunctionPageAwaited(__page,');
  expect(handler).not.toContain('__ssr(');
});

test('an island-free function page ships no client entry (hasClientEntry false)', () => {
  const entry = renderEntry(buildEntryDescriptor([functionRoute], { ssg: true }));
  // The dev client-script descriptor is compile-time-disabled for this entry.
  expect(entry).toContain('devClientScriptSrc: import.meta.env.DEV && false ?');
});

test('a function page composing an island keeps island delivery wiring (true)', () => {
  const desc = buildEntryDescriptor([functionRoute], {
    ssg: true,
    islandTagNames: ['open-counter'],
    islandFiles: ['open-counter.ts'],
  });
  const entry = renderEntry(desc);
  expect(entry).toContain('devClientScriptSrc: import.meta.env.DEV && true ?');
  expect(entry).toContain('"open-counter": "/app/islands/open-counter.ts"');
});
