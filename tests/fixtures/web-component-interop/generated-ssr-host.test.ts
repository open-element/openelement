/**
 * The real shadow-host SSR island (Node, no browser, no build).
 *
 * This test reads the fixture's real authored island module and drives the
 * clean-slate compiler over it; nothing here hand-writes generated output. It
 * pins the product-lane facts the fixture depends on:
 *
 * - the compiler derives the tag from the island module path through the same
 *   `analyzeModule` / `compileComponent` entry the Router build uses;
 * - the island is a live shadow component with inferred typed props (`title`,
 *   `note` with destructured defaults), an observed attribute channel and a
 *   side-effect CSS import that becomes the shadow stylesheet;
 * - the emitted client module calls `defineIsland` with `root`, observed
 *   attributes and styles, and emits no direct `customElements.define`;
 * - the emitted SSR module renders the host with a DSD `<template
 *   shadowrootmode="open">`, a marked style link, escaped literal attributes
 *   and text, and the light child after `</template>`;
 * - the real page nests the host with literal attributes and a light child.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { analyzeModule, compileComponent, compileServerModule } from '@openelement/compiler';
import { loadInteropCorpus } from './qualify.ts';
import { analyzeGeneratedSsrStyleLinks } from './ssr-verify.ts';

const fixtureRoot = new URL('./', import.meta.url);

const islandFile = 'app/components/interop-generated-ssr-card.tsx';
const pageFile = 'app/components/page-interop-home.tsx';
const tag = 'interop-generated-ssr-card';
const styleHref = '/client/assets/oe-interop-generated-ssr-card.css';

function readFixtureFile(relativePath: string): Promise<string> {
  return readFile(fileURLToPath(new URL(relativePath, fixtureRoot)), 'utf8');
}

/**
 * Execute one compiled clean-slate SSR module in-process. The compiled module's
 * only bare import is the clean-slate HTML serializer, which is injected into
 * the data-URL module from the real `@openelement/element/html` module; CSS
 * side-effect imports are dropped exactly like a Node SSR loader would.
 */
async function renderCompiledSsr(
  code: string,
  exportName: string,
  props: Record<string, unknown>,
  options: Record<string, unknown>,
): Promise<string> {
  const html = await import('@openelement/element/html');
  const holder = globalThis as typeof globalThis & { __oeInteropHtml?: typeof html };
  holder.__oeInteropHtml = html;
  const transformed = code
    .replace(/^\s*import\s+['"][^'"]*\.css['"];?\s*$/gm, '')
    .replace(
      /import\s*\{([^}]+)\}\s*from\s*['"]@openelement\/element\/html['"];?/g,
      (_match, names: string) => `const {${names}} = globalThis.__oeInteropHtml;`,
    );
  try {
    const module = (await import(
      `data:text/javascript,${encodeURIComponent(transformed)}`
    )) as Record<string, unknown>;
    const fn = module[exportName] as
      | ((input: Record<string, unknown>, opts: Record<string, unknown>) => unknown)
      | undefined;
    if (!fn) throw new Error(`missing SSR export ${exportName}`);
    return String(fn(props, options));
  } finally {
    delete holder.__oeInteropHtml;
  }
}

test('the real generated shadow island compiles to a live island with inferred props and styles', async () => {
  const source = await readFixtureFile(islandFile);
  const corpus = await loadInteropCorpus(fixtureRoot);

  const analysis = analyzeModule(source, islandFile);
  expect(analysis.diagnostics).toEqual([]);
  expect(analysis.tag).toBe(tag);
  expect(analysis.tag).toBe(corpus.generatedSsrHost.tag);
  expect(analysis.components).toHaveLength(1);
  const component = analysis.components[0]!;
  expect(component.name).toBe('InteropGeneratedSsrCard');
  expect(component.tag).toBe(tag);
  expect(component.liveness).toBe('live');
  expect(component.rootMode).toBe('shadow');
  expect(component.shadowDelegatesFocus).toBe(false);
  expect(component.cssImports).toEqual(['./interop-generated-ssr-card.css']);
  expect(component.slots).toEqual(['x']);
  // Props come from the destructured parameter type with parameter defaults.
  expect(component.props).toEqual([
    { name: 'title', type: 'string', optional: true, defaultValueCode: "''" },
    { name: 'note', type: 'string', optional: true, defaultValueCode: "''" },
  ]);

  const compiled = compileComponent(source, {
    filePath: islandFile,
    resolveStyleUrl: (specifier, importer) => {
      expect(specifier).toBe('./interop-generated-ssr-card.css');
      expect(importer).toBe(islandFile);
      return styleHref;
    },
  });
  expect(compiled.tag).toBe(tag);
  expect(compiled.tag).toBe(corpus.generatedSsrHost.tag);
  expect(compiled.componentName).toBe('InteropGeneratedSsrCard');
  expect(compiled.liveness).toBe('live');
  expect(compiled.rootMode).toBe('shadow');
  expect(compiled.props).toEqual(component.props);
  expect(compiled.cssImports).toEqual(['./interop-generated-ssr-card.css']);
  expect(compiled.diagnostics).toEqual([]);

  const code = compiled.clientCode;
  expect(code).toContain(`defineIsland(${JSON.stringify(tag)}, {`);
  expect(code).toContain('root: "shadow",');
  expect(code).toContain('observedAttributes: ["title", "note"],');
  expect(code).toContain(`styles: [${JSON.stringify(styleHref)}],`);
  expect(code).toContain('mount(ctx)');
  expect(code).toContain('tx(walk(root, [0, 0, 0]), () => (heading.value));');
  expect(code).toContain('tx(walk(root, [0, 1, 0]), () => (body.value));');
  expect(code).not.toContain('customElements.define');
  const tplLiteral = code.split('const _t0 = tpl(')[1]?.split(');')[0];
  const tplHtml = JSON.parse(tplLiteral ?? '""') as string;
  expect(tplHtml).toContain('<article part=card>');
  expect(tplHtml).toContain('<h2 class=interop-styled>');
  expect(tplHtml).toContain('<slot name=x></slot>');

  const ssrCode = compiled.ssrCode;
  expect(ssrCode).toContain(`renderIslandHost({ tag: ${JSON.stringify(tag)}, root: "shadow"`);
  expect(ssrCode).toContain(`styles: [${JSON.stringify(styleHref)}]`);
  expect(ssrCode).toContain('__h("article", { "part": "card" }');
  expect(ssrCode).toContain('__h("slot", { "name": "x" })');
  expect(ssrCode).toContain('children: opts.children');

  // Zero legacy baggage: no sidecar and no diagnostic.
  expect(source).not.toContain('export const openElement');
});

test('the compiled shadow card SSR emits the DSD template, authored style link, escaped props and light slot', async () => {
  const source = await readFixtureFile(islandFile);
  const compiled = compileComponent(source, {
    filePath: islandFile,
    resolveStyleUrl: () => styleHref,
  });
  const html = await renderCompiledSsr(
    compiled.ssrCode,
    'InteropGeneratedSsrCard__ssr',
    {
      id: 'generated-ssr-host',
      title: 'a "b" <c>',
      note: '<script>alert(1)</script>',
    },
    {
      activate: 'load',
      children: '<span slot="x">light &amp; child</span>',
    },
  );
  expect(html).toContain('<interop-generated-ssr-card data-oe-ssr="" data-oe-activate="load"');
  expect(html).toContain('id="generated-ssr-host"');
  expect(html).toContain('title="a &quot;b&quot; &lt;c&gt;"');
  expect(html).toContain('note="&lt;script&gt;alert(1)&lt;/script&gt;"');
  expect(html).toContain('<template shadowrootmode="open">');
  expect(html).toContain(`<link rel="stylesheet" href="${styleHref}" data-oe-static-styles>`);
  expect(html).toContain('<article part="card">');
  expect(html).toContain('<h2 class="interop-styled">a &quot;b&quot; &lt;c&gt;</h2>');
  expect(html).toContain('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  expect(html).toContain('<slot name="x"></slot>');
  expect(html).toContain(
    '</template><span slot="x">light &amp; child</span></interop-generated-ssr-card>',
  );
  expect(html).not.toContain('<script');
});

test('the real generated page nests the shadow host with literal attributes and a light child', async () => {
  const page = await readFixtureFile(pageFile);

  expect(page).toContain("import InteropGeneratedSsrCard from './interop-generated-ssr-card.tsx'");
  expect(page).toContain('<InteropGeneratedSsrCard');
  // The standard SSR shape: literal/static attributes on the shadow host.
  expect(page).toContain(`title='a "b" <c>'`);
  expect(page).toContain(`note='<script>alert(1)</script>'`);
  expect(page).toContain("id='generated-ssr-host'");
  // The light child the DSD template's `<slot name='x'>` projects.
  expect(page).toContain("<span slot='x'>light & child</span>");
  expect(page).not.toContain('export const openElement');

  const route = await readFixtureFile('app/routes/index.tsx');
  expect(route).toContain("import InteropHomePage from '../components/page-interop-home.tsx';");
  expect(route).toContain('<InteropHomePage />');
});

test('the real generated page compiles with the literal host attributes and light child', async () => {
  const pageSource = await readFixtureFile(pageFile);
  const page = compileServerModule(pageSource, {
    filePath: pageFile,
    resolveImport(specifier) {
      if (specifier === './interop-fixture.tsx') {
        return {
          kind: 'live',
          tag: 'interop-fixture',
          moduleId: 'fixture.ssr.mjs',
          ssrExport: 'InteropFixture__ssr',
        };
      }
      if (specifier === './interop-generated-host.tsx') {
        return {
          kind: 'live',
          tag: 'interop-generated-host',
          moduleId: 'host.ssr.mjs',
          ssrExport: 'InteropGeneratedHost__ssr',
        };
      }
      if (specifier === './interop-generated-ssr-card.tsx') {
        return {
          kind: 'live',
          tag,
          moduleId: 'card.ssr.mjs',
          ssrExport: 'InteropGeneratedSsrCard__ssr',
        };
      }
      return null;
    },
  });
  expect(page.diagnostics).toEqual([]);
  const code = page.code;
  // The authored literal/static attributes cross the server page → live island
  // boundary as canonical prop values, with the light child as trusted markup.
  expect(code).toContain(
    'InteropGeneratedSsrCard__ssr({ "id": "generated-ssr-host", "title": "a \\"b\\" <c>", "note": "<script>alert(1)</script>" }',
  );
  expect(code).toContain('children: __h("span", { "slot": "x" }, "light &amp; child")');
  expect(code).toContain(
    `globalThis.__oeTrackIsland?.(${JSON.stringify(tag)}, "card.ssr.mjs", "load")`,
  );
  expect(code).toContain(
    'globalThis.__oeTrackIsland?.("interop-generated-host", "host.ssr.mjs", "load")',
  );
  expect(code).toContain(
    'globalThis.__oeTrackIsland?.("interop-fixture", "fixture.ssr.mjs", "load")',
  );
  expect(code).not.toContain('customElements.define');

  // The page component itself is static: zero client JavaScript.
  const pageCompiled = compileComponent(pageSource, { filePath: pageFile });
  expect(pageCompiled.liveness).toBe('static');
  expect(pageCompiled.rootMode).toBe('light');
  expect(pageCompiled.clientCode).toContain('export const __oeLiveness = "static";');
  expect(pageCompiled.clientCode).not.toContain('defineIsland');
});

/** The authored shadow stylesheet of the real fixture. */
const AUTHORED_SHEET = styleHref;
/** A second authored sheet for the multi-sheet authored-order contract. */
const SECOND_SHEET = '/client/assets/oe-interop-secondary.css';

/** One canonical marked DSD link spelling. */
function markedLink(href: string): string {
  return `<link rel="stylesheet" href="${href}" data-oe-static-styles />`;
}

/** A generated shadow host region with the given links inside/after the template. */
function styleLinkRegion(inside: readonly string[], outside: readonly string[] = []): string {
  return (
    `<interop-generated-ssr-card id="generated-ssr-host"><template shadowrootmode="open">` +
    inside.map(markedLink).join('') +
    '<article part="card"><h2 class="interop-styled"><!--oe:t:0-->a "b" &lt;c&gt;<!--oe:/t:0--></h2></article>' +
    '</template>' +
    outside.map(markedLink).join('') +
    '<span slot="x">light &amp; child</span></interop-generated-ssr-card>'
  );
}

test('the authored clean-slate DSD stylesheet delivery is accepted', () => {
  const analysis = analyzeGeneratedSsrStyleLinks(styleLinkRegion([AUTHORED_SHEET]), tag, [
    AUTHORED_SHEET,
  ]);
  expect(analysis.failures).toEqual([]);
  expect(analysis.markedHrefs).toEqual([AUTHORED_SHEET]);
  expect(analysis.insideTemplate).toBe(true);
});

test('the DSD style-link contract fails closed on every falsification of the rule', () => {
  // One link per delivered sheet: a duplicate is refused even at the right count.
  const duplicate = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([AUTHORED_SHEET, AUTHORED_SHEET]),
    tag,
    [AUTHORED_SHEET],
  );
  expect(
    duplicate.failures.some((failure) => failure.includes('duplicate marked stylesheet link')),
  ).toBe(true);

  // A link after `</template>` cannot reach the shadow tree: it is not inside.
  const outside = analyzeGeneratedSsrStyleLinks(styleLinkRegion([], [AUTHORED_SHEET]), tag, [
    AUTHORED_SHEET,
  ]);
  expect(outside.insideTemplate).toBe(false);
  expect(
    outside.failures.some((failure) => failure.includes('is not inside the DSD template')),
  ).toBe(true);

  // A missing link is never silently accepted.
  const missing = analyzeGeneratedSsrStyleLinks(styleLinkRegion([]), tag, [AUTHORED_SHEET]);
  expect(
    missing.failures.some((failure) =>
      failure.includes('exactly one marked stylesheet link per delivered sheet'),
    ),
  ).toBe(true);

  // Multiple authored sheets must appear in authored CSS import order.
  const reversed = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([SECOND_SHEET, AUTHORED_SHEET]),
    tag,
    [AUTHORED_SHEET, SECOND_SHEET],
  );
  expect(
    reversed.failures.some((failure) =>
      failure.includes("do not match the build's delivered list"),
    ),
  ).toBe(true);

  // An unmarked link is not a DSD static-style carrier and does not count.
  const unmarked = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([AUTHORED_SHEET]).replace(' data-oe-static-styles', ''),
    tag,
    [AUTHORED_SHEET],
  );
  expect(
    unmarked.failures.some((failure) =>
      failure.includes('exactly one marked stylesheet link per delivered sheet'),
    ),
  ).toBe(true);

  // A tag the build published no row for is a delivery regression, not "nothing to check".
  const noSeed = analyzeGeneratedSsrStyleLinks(styleLinkRegion([]), tag, []);
  expect(noSeed.failures.some((failure) => failure.includes('published no style-link row'))).toBe(
    true,
  );
});
