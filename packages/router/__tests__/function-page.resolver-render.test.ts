/**
 * Server-component source resolver and renderFunctionPage contract rows.
 *
 * Split from `function-page.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); pure fixtures live in
 * `function-page-testlib.ts`.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { compileServerComponentModule } from '@openelement/compiler';
import { PageErrorCode } from '../src/internal/error-codes.ts';
import { renderFunctionPage, renderFunctionPageAwaited } from '../src/internal/page-render.ts';
import { createServerComponentSourceResolver } from '../src/vite/internal/server-component-host.ts';
import { collectShadowClassCandidates } from '../src/vite/internal/collect-shadow-candidates.ts';
import { createClassCandidateRegistry } from '@openelement/compiler';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';
import { generateClientEntry } from '../src/vite/internal/ssg/entry-client-codegen.ts';
import { FUNCTION_ROUTE_SOURCE, codeOf, functionRoute } from './function-page-testlib.ts';

test('a function-page-only project admits no islands and no static components', () => {
  const desc = buildEntryDescriptor([functionRoute], { ssg: true });
  expect(desc.islands).toEqual([]);
  expect(desc.staticComponents).toEqual([]);
  // No islands and no enhanced forms → no client entry exists to ship.
  expect(desc.islands.length > 0 || desc.hasEnhancedForms === true).toEqual(false);
});

test('createServerComponentSourceResolver probes relative spellings and fails open-to-null', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-resolve-'));
  try {
    await writeFile(join(dir, 'shell.tsx'), `export function Shell() { return <div></div>; }`);
    await writeFile(join(dir, 'header.ts'), `export function Header() { return <p></p>; }`);
    await mkdir(join(dir, 'parts'), { recursive: true });
    await writeFile(join(dir, 'parts', 'index.tsx'), `export const x = 1;`);
    const resolve = createServerComponentSourceResolver({ root: dir });
    const importer = join(dir, 'about.tsx');
    expect(resolve('./shell.tsx', importer)?.source).toContain('export function Shell()');
    expect(resolve('./header', importer)?.source).toContain('export function Header()');
    expect(resolve('./parts', importer)?.source).toContain('export const x = 1;');
    // Unreadable targets answer null — the compile turns that into its own
    // coded unresolvable-import rejection.
    expect(await resolve('./missing.tsx', importer)).toEqual(null);
    expect(await resolve('not-a-real-package-xyz', importer)).toEqual(null);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a non-source import (JSON data module) resolves to null — its bytes never reach the parser', async () => {
  // A route module importing a `.json` data module is ordinary authored
  // source shape (www's 404 imports its redirect table). The resolver feeds
  // the compiler, which parses every answer as TSX; handing it the JSON bytes
  // crashed the parse with an unrelated TypeScript emit failure instead of
  // composing nothing. A non-source spelling answers null, so the import is
  // simply not a composition candidate.
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-resolve-json-'));
  try {
    await writeFile(join(dir, 'table.json'), `{"redirects":[]}`);
    await writeFile(join(dir, 'page.css'), `.a{}`);
    const resolve = createServerComponentSourceResolver({ root: dir });
    const importer = join(dir, 'about.tsx');
    expect(await resolve('./table.json', importer)).toEqual(null);
    expect(await resolve('./page.css', importer)).toEqual(null);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('an explicit non-source import is never satisfied by a source sibling', async () => {
  // `./table.json` names the JSON data module — never the `table.json.ts`
  // that happens to sit beside it. Suffix probing may only append to a
  // spelling that can carry source: an explicit non-source extension is a
  // different module identity, and inventing a source file for it would hand
  // the parser a module the page never imported. The answer must not depend
  // on which unrelated files exist in the directory.
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-resolve-nonsource-'));
  try {
    await writeFile(join(dir, 'table.json'), `{"redirects":[]}`);
    await writeFile(
      join(dir, 'table.json.ts'),
      `export function Ghost(props: { label: string }) { return <b>{props.label}</b>; }`,
    );
    await writeFile(join(dir, 'page.css'), `.a{}`);
    await writeFile(join(dir, 'page.css.ts'), `export const sheet = 1;`);
    await mkdir(join(dir, 'parts.v2'), { recursive: true });
    await writeFile(join(dir, 'parts.v2', 'index.ts'), `export const v2 = 1;`);
    const resolve = createServerComponentSourceResolver({ root: dir });
    const importer = join(dir, 'about.tsx');
    expect(await resolve('./table.json', importer)).toEqual(null);
    expect(await resolve('./page.css', importer)).toEqual(null);
    // The sibling source files are real and reachable through their OWN
    // spellings — the rejection is the identity rule, not a blanket ban.
    expect(resolve('./table.json.ts', importer)?.source).toContain('export function Ghost');
    // A dotted DIRECTORY keeps its bundler resolution: index probing names
    // another module identity, not a source suffix appended to this spelling.
    expect(resolve('./parts.v2', importer)?.source).toContain('export const v2');
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('extension resolution still resolves every real source candidate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-resolve-positive-'));
  try {
    await writeFile(join(dir, 'plain.ts'), `export const kind = 'ts';`);
    await writeFile(join(dir, 'view.tsx'), `export const kind = 'tsx';`);
    await writeFile(join(dir, 'mod.mts'), `export const kind = 'mts';`);
    await writeFile(join(dir, 'legacy.js'), `export const kind = 'js';`);
    await mkdir(join(dir, 'parts'), { recursive: true });
    await writeFile(join(dir, 'parts', 'index.tsx'), `export const kind = 'index-tsx';`);
    const resolve = createServerComponentSourceResolver({ root: dir });
    const importer = join(dir, 'about.tsx');
    // Explicit source spellings read that file.
    expect(resolve('./plain.ts', importer)?.source).toContain("'ts'");
    expect(resolve('./view', importer)).toEqual({
      fileName: join(dir, 'view.tsx'),
      source: `export const kind = 'tsx';`,
    });
    expect(resolve('./mod.mts', importer)?.source).toContain("'mts'");
    // Extensionless spellings keep probing the whole candidate list.
    expect(resolve('./mod', importer)?.source).toContain("'mts'");
    expect(resolve('./legacy', importer)?.source).toContain("'js'");
    // A `.js` spelling whose file is authored `.ts` (the TS ESM import
    // rewrite) still resolves through the stripped stem.
    expect(resolve('./plain.js', importer)?.source).toContain("'ts'");
    // Directory spellings resolve their index.
    expect(resolve('./parts', importer)?.source).toContain("'index-tsx'");
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a page importing ./table.json composes nothing from a neighbouring table.json.ts', async () => {
  // Consumer form: the compile-time composition channel must never adopt a
  // module the page did not import. The real source sibling composes by call;
  // the JSON import is answered with nothing, so its JSX child fails closed
  // with the compiler's own coded rejection instead of the unrelated
  // "Debug Failure. Output generation failed" the sibling's bytes produced.
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-compose-json-'));
  try {
    await writeFile(join(dir, 'table.json'), `{"redirects":[]}`);
    await writeFile(
      join(dir, 'table.json.ts'),
      `export function Ghost(props: { label: string }) { return <b>{props.label}</b>; }`,
    );
    await writeFile(
      join(dir, 'shell.tsx'),
      `export function Shell(props: { label: string }) { return <div>{props.label}</div>; }`,
    );
    const importer = join(dir, 'about.tsx');
    const resolve = createServerComponentSourceResolver({ root: dir });
    const compile = (source: string): ReturnType<typeof compileServerComponentModule> =>
      compileServerComponentModule(source, importer, {
        resolveModule: (specifier) => resolve(specifier, importer) ?? undefined,
      });
    const composed = compile(
      [
        "import { Shell } from './shell.tsx';",
        'export function AboutPage(props: { label: string }) {',
        '  return <main><Shell label={props.label}></Shell></main>;',
        '}',
      ].join('\n'),
    );
    expect(composed).not.toEqual(null);
    expect(composed!.code).toContain('Shell(');
    expect(() =>
      compile(
        [
          "import { Ghost } from './table.json';",
          'export function OtherPage(props: { label: string }) {',
          '  return <main><Ghost label={props.label}></Ghost></main>;',
          '}',
        ].join('\n'),
      ),
    ).toThrowError(/OEC9032/);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('renderFunctionPage refuses a page whose render is not a function', () => {
  expect(() => renderFunctionPage({ kind: 'function-page' }, {})).toThrowError(
    /function page render is not a function/,
  );
  expect(codeOf(() => renderFunctionPage({ kind: 'function-page' }, {}))).toEqual(
    PageErrorCode.FUNCTION_RENDER,
  );
  expect(codeOf(() => renderFunctionPage(null, {}))).toEqual(PageErrorCode.FUNCTION_RENDER);
});

test('renderFunctionPage refuses props carrying children — the composition channel is compiler-owned', () => {
  const page = { kind: 'function-page', render: () => '<p>x</p>' };
  expect(codeOf(() => renderFunctionPage(page, { children: '<script>alert(1)</script>' }))).toEqual(
    PageErrorCode.FUNCTION_PROPS,
  );
  // A benign call renders through the descriptor render untouched.
  const benign = { kind: 'function-page', render: (_props?: unknown) => '<p>ok</p>' };
  const syncHtml: string = renderFunctionPage(benign, { title: 'x' });
  expect(syncHtml).toEqual('<p>ok</p>');
  expect(typeof syncHtml).toEqual('string');
});

test('the shadow-candidate collection registers a function page module light-root candidates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-function-page-candidates-'));
  try {
    const file = 'about.tsx';
    await writeFile(join(dir, file), FUNCTION_ROUTE_SOURCE, 'utf8');
    const candidates = createClassCandidateRegistry();
    const contributed = await collectShadowClassCandidates({
      root: dir,
      modules: [{ path: file }],
      candidates,
    });
    expect(contributed).toBeGreaterThan(0);
    expect(candidates.forModule(join(dir, file))).toContain('about-page');
    // Light-root registration: the document-sheet view carries the tokens.
    expect(candidates.allLight()).toContain('about-page');
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('renderFunctionPageAwaited is Promise<string>; a sync render still fulfills with that string', async () => {
  const awaitedHtml: Promise<string> = renderFunctionPageAwaited(
    { render: () => '<p>later</p>' },
    {},
  );
  expect(await awaitedHtml).toEqual('<p>later</p>');
});

test('a direct function page marks its top-level custom-element root for morph preservation', async () => {
  const page = {
    render: () =>
      '<form-page data-oe-prop-seed="{}"><template shadowrootmode="open"></template></form-page>',
  };
  expect(await renderFunctionPageAwaited(page, {})).toEqual(
    '<form-page data-oe-page-root="" data-oe-prop-seed="{}"><template shadowrootmode="open"></template></form-page>',
  );
  expect(renderFunctionPage(page, {})).toEqual(
    '<form-page data-oe-page-root="" data-oe-prop-seed="{}"><template shadowrootmode="open"></template></form-page>',
  );
  // A plain document root (or a custom element nested inside one) is not a page root.
  expect(
    await renderFunctionPageAwaited({ render: () => '<main><form-page></form-page></main>' }, {}),
  ).toEqual('<main><form-page></form-page></main>');
  // An already-marked host is returned unchanged.
  const marked = '<form-page data-oe-page-root=""></form-page>';
  expect(await renderFunctionPageAwaited({ render: () => marked }, {})).toEqual(marked);
});

test('markFunctionPageRoot skips leading comments linearly and respects attribute boundaries', () => {
  const page = (html: string) => ({ render: () => html });
  expect(
    renderFunctionPage(
      page('  <!-- lead -->\n<!-- second -->\t<form-page data-x="1"></form-page>'),
      {},
    ),
  ).toEqual(
    '  <!-- lead -->\n<!-- second -->\t<form-page data-oe-page-root="" data-x="1"></form-page>',
  );
  // An unclosed leading comment leaves the render HTML untouched.
  const unclosed = '<!-- <form-page></form-page>';
  expect(renderFunctionPage(page(unclosed), {})).toEqual(unclosed);
  // Only a complete attribute name counts; a longer name still gets marked.
  expect(
    renderFunctionPage(page('<form-page data-oe-page-root-extra=""></form-page>'), {}),
  ).toEqual('<form-page data-oe-page-root="" data-oe-page-root-extra=""></form-page>');
  // A long run of hyphenated characters is scanned once, never backtracked.
  const hostile = `<${'a-'.repeat(5000)}!>`;
  expect(renderFunctionPage(page(hostile), {})).toEqual(hostile);
});

test('the sync seam still String()s a thenable and does not observe it', async () => {
  let observed = 0;
  const promise = Promise.resolve('<p>hidden</p>');
  const originalThen = promise.then.bind(promise);
  promise.then = ((...args: Parameters<Promise<string>['then']>) => {
    observed += 1;
    return originalThen(...args);
  }) as Promise<string>['then'];
  const coerced: string = renderFunctionPage({ render: () => promise }, {});
  expect(coerced).toEqual('[object Promise]');
  expect(observed).toEqual(0);
  await promise;
});

test('renderFunctionPageAwaited rejects with the original reason', async () => {
  const reason = new Error('boom-origin');
  const awaited = renderFunctionPageAwaited({ render: () => Promise.reject(reason) }, {});
  await expect(awaited).rejects.toBe(reason);
});

test('the awaited seam uses the same synchronous boundary codes', () => {
  expect(codeOf(() => renderFunctionPageAwaited({ kind: 'function-page' }, {}))).toEqual(
    PageErrorCode.FUNCTION_RENDER,
  );
  const page = { render: () => '<p>x</p>' };
  expect(codeOf(() => renderFunctionPageAwaited(page, { children: '<script>' }))).toEqual(
    PageErrorCode.FUNCTION_PROPS,
  );
});

test('a function page does not put server helpers or the page function on the client entry', () => {
  const client = generateClientEntry([]);
  expect(client).not.toContain('@openelement/element/internal/server');
  expect(client).not.toContain('renderFunctionPage');
  expect(client).not.toContain('AboutPage');
  expect(client).not.toContain('__h(');
});
