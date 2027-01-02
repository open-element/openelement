/**
 * Generated-host AUTHORITY test — Node only, no browser, no build.
 *
 * The generated host must be a real product-lane artifact, not fixture
 * hand-writing. This test therefore:
 *
 * - reads the REAL authored island (`app/components/interop-generated-host.tsx`);
 * - runs the clean-slate compiler's `analyzeModule` and `compileComponent` over
 *   that source (the same tag derivation and liveness/root analysis the Router
 *   build uses);
 * - asserts compiler facts on the emitted client/SSR modules (live island,
 *   shadow root mode, template slots/part/event lowering, no registration, no
 *   legacy sidecar), not a regex over built HTML;
 * - checks the fixture page/client/route wiring still mirrors the canonical
 *   corpus block.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { analyzeModule, compileComponent } from '@openelement/compiler';
import { loadInteropCorpus } from './qualify.ts';

const fixtureRoot = new URL('./', import.meta.url);
const islandFile = 'app/components/interop-generated-host.tsx';

function readFixtureFile(relativePath: string): Promise<string> {
  return readFile(fileURLToPath(new URL(relativePath, fixtureRoot)), 'utf8');
}

test('the real generated-host island compiles to a live shadow island with the corpus tag', async () => {
  const corpus = await loadInteropCorpus(fixtureRoot);
  const source = await readFixtureFile(islandFile);

  // Tag authority: the clean-slate compiler derives the tag from the island
  // module path, the same authority the Router build uses.
  const analysis = analyzeModule(source, islandFile);
  expect(analysis.diagnostics).toEqual([]);
  expect(analysis.tag).toBe(corpus.generatedHost.tag);
  expect(analysis.components).toHaveLength(1);
  const component = analysis.components[0]!;
  expect(component.name).toBe('InteropGeneratedHost');
  expect(component.tag).toBe(corpus.generatedHost.tag);
  expect(component.liveness).toBe('live');
  expect(component.liveReasons).toContain('onClick event handler');
  expect(component.rootMode).toBe('shadow');
  expect(component.shadowDelegatesFocus).toBe(false);
  // Props and slots are inferred from the authored function without a sidecar.
  expect(component.props).toEqual([
    { name: 'id', type: 'string', optional: true, defaultValueCode: undefined },
  ]);
  expect(component.slots).toEqual([corpus.generatedHost.captionSlotName, 'default']);
  expect(component.cssImports).toEqual([]);

  const compiled = compileComponent(source, { filePath: islandFile });
  expect(compiled.tag).toBe(corpus.generatedHost.tag);
  expect(compiled.componentName).toBe('InteropGeneratedHost');
  expect(compiled.liveness).toBe('live');
  expect(compiled.rootMode).toBe('shadow');
  expect(compiled.props).toEqual(component.props);
  expect(compiled.cssImports).toEqual([]);
  expect(compiled.diagnostics).toEqual([]);

  const code = compiled.clientCode;
  expect(code).toContain(`defineIsland(${JSON.stringify(corpus.generatedHost.tag)}, {`);
  expect(code).toContain('root: "shadow",');
  expect(code).toContain('observedAttributes: ["id"],');
  expect(code).toContain('mount(ctx)');
  // The authored onClick handler is lowered to a runtime listener binding on
  // the shadow button: no DOM event attribute, no host dispatch API.
  expect(code).toContain('on(walk(root, [0, 1]), "click", noteAuthoredHit);');
  expect(code).not.toContain('customElements.define');
  expect(code).not.toContain('setAttribute("onClick"');
  // The authored shadow channels (slots, part, control id) survive lowering.
  const tplLiteral = code.split('const _t0 = tpl(')[1]?.split(');')[0];
  const tplHtml = JSON.parse(tplLiteral ?? '""') as string;
  expect(tplHtml).toContain('<section id=generated-panel>');
  expect(tplHtml).toContain(`<slot name=${corpus.generatedHost.captionSlotName}></slot>`);
  expect(tplHtml).toContain(
    `<button id=${corpus.generatedHost.controlId} part=${corpus.generatedHost.controlPart} type=button>generated host</button>`,
  );
  expect(tplHtml).toContain('<slot></slot>');

  // SSR output renders the same authored shadow content inside the island host.
  const ssrCode = compiled.ssrCode;
  expect(ssrCode).toContain(
    `renderIslandHost({ tag: ${JSON.stringify(corpus.generatedHost.tag)}, root: "shadow"`,
  );
  expect(ssrCode).toContain('__h("section", { "id": "generated-panel" }');
  expect(ssrCode).toContain(`"part": ${JSON.stringify(corpus.generatedHost.controlPart)}`);
  expect(ssrCode).toContain(
    `__h("slot", { "name": ${JSON.stringify(corpus.generatedHost.captionSlotName)} })`,
  );
  expect(ssrCode).toContain('__h("slot", null)');

  // Zero legacy baggage: no sidecar and no OEC9051 diagnostic.
  expect(source).not.toContain('export const openElement');
  // The authored handler writes the corpus-declared counter key.
  expect(source).toContain(corpus.generatedHost.hitsStateKey);
});

test('the fixture page/client wiring mirrors the corpus generated-host block', async () => {
  const corpus = await loadInteropCorpus(fixtureRoot);
  const generatedHost = corpus.generatedHost;
  const page = await readFixtureFile('app/components/page-interop-home.tsx');
  const client = await readFixtureFile('app/client/interop-client.ts');
  const route = await readFixtureFile('app/routes/index.tsx');

  // Clean JSX wiring: the page imports the generated-host component module (the
  // path derives the corpus tag) and renders it with the corpus host id.
  expect(page).toContain(`import InteropGeneratedHost from './${generatedHost.tag}.tsx'`);
  expect(page).toContain(`<InteropGeneratedHost id='${generatedHost.id}'>`);
  expect(page).toContain(`id='${generatedHost.lightCaptionId}'`);
  expect(page).toContain(`slot='${generatedHost.captionSlotName}'`);
  for (const id of Object.values(generatedHost.ids)) {
    expect(page).toContain(`id='${id}'`);
  }

  // The route mounts the static page component instead of a hand-written tag.
  expect(route).toContain("import InteropHomePage from '../components/page-interop-home.tsx';");
  expect(route).toContain('<InteropHomePage />');

  // The fixture client is the one foreign-tag definer and pre-upgrade capturer:
  // its declared host tag, placement ids and counter key are corpus data.
  expect(client).toContain(generatedHost.tag);
  for (const id of Object.values(generatedHost.ids)) {
    expect(client).toContain(id);
  }
  expect(client).toContain(generatedHost.hitsStateKey);

  // The authored host control id/part and shadow root are canonical clean JSX.
  const island = await readFixtureFile(islandFile);
  expect(island).toContain(`id='${generatedHost.controlId}'`);
  expect(island).toContain(`part='${generatedHost.controlPart}'`);
  expect(island).toContain("<template shadowrootmode='open'>");
  expect(island).not.toContain('export const openElement');
});
