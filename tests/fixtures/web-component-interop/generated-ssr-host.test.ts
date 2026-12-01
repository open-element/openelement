/**
 * M11 complete vertical — the REAL ssr:true generated shadow host island
 * (Node, no browser, no build).
 *
 * This test reads the fixture's real authored island module and drives the REAL
 * compiler lane over it; nothing here hand-writes generated output. It pins the
 * product-lane facts the vertical depends on:
 *
 * - the island derives its tag through the one island-path admission
 *   (`transformIslandSource`, the same call the router site resolver makes);
 * - the compiler admits it and returns the compiler-owned host export identity
 *   (`InteropGeneratedSsrCard__ssrHost`);
 * - the emitted shadow tail has the current host-producer ABI: the third
 *   `attributes` parameter, the canonical property-seeding call over the
 *   descriptor rows, the conditional `attributes` forwarding, and the
 *   `nestedHost` light-child parameter — the producer is what seeds
 *   literal/static host attributes into content props;
 * - the module executes no registration (registration stays the entry's one
 *   guard-owned decision);
 * - the REAL generated page nests the host with literal attributes and a light
 *   child, which is the standard SSR shape the vertical renders.
 *
 * The executable end-to-end bytes (real compiler + real guard + real serializer
 * nested seam + real emitted producer) live in the router vertical test; this
 * file is the fixture product-fact layer for the same module.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { transformIslandSource } from '@openelement/element/build-utils';
import { compileGeneratedElementIfAdmitted } from '@openelement/compiler';
import { extractRequestTimeStyleLinks } from '../../lib/qualify-harness/style-links.ts';
import { analyzeGeneratedSsrStyleLinks } from './ssr-verify.ts';

const fixtureRoot = new URL('./', import.meta.url);

/** The build's default islands directory (`packages/router/src/vite/internal/paths.ts`). */
const islandsDir = 'app/islands';
const islandFile = 'app/islands/interop-generated-ssr-card.tsx';
const tag = 'interop-generated-ssr-card';

function readFixtureFile(relativePath: string): Promise<string> {
  return readFile(fileURLToPath(new URL(relativePath, fixtureRoot)), 'utf8');
}

test('the real ssr:true generated shadow island compiles to the host-producer ABI', async () => {
  const source = await readFixtureFile(islandFile);

  // Tag authority: the same island-path admission the router's generated-element
  // site resolver calls (empty source keeps the derivation; code is ignored).
  const { islands } = transformIslandSource('', { islandsDir, filePath: islandFile });
  expect(islands.map((island) => island.tagName)).toEqual([tag]);

  const compiled = compileGeneratedElementIfAdmitted(source, islandFile, { site: { tag } });
  expect(compiled).not.toBeNull();
  expect(compiled?.tag).toEqual(tag);
  expect(compiled?.component).toEqual('InteropGeneratedSsrCard');
  // The compiler owns the emitted export identity; the fixture consumes it.
  expect(compiled?.ssrHostExport).toEqual('InteropGeneratedSsrCard__ssrHost');

  const code = compiled!.code;
  // The real shadow descriptor + the declared primitive property rows.
  expect(code).toContain('root: "shadow-open"');
  expect(code).toContain(
    '    { name: "title", attribute: "title", type: "string", reflect: false, default: "" },',
  );
  expect(code).toContain(
    '    { name: "note", attribute: "note", type: "string", reflect: false, default: "" },',
  );
  // M11 host-producer ABI: third host-attribute parameter, canonical property
  // seeding over the SAME descriptor rows, conditional host-attribute forwarding.
  expect(code).toContain(
    // M09-2e / #1803: the island declares a stylesheet on its shadow root, so
    // the emitted host producer grows the typed styleLinks channel. The trailing
    // `nestedHost` parameter is the nested light-child composition seam.
    'export function InteropGeneratedSsrCard__ssrHost(props, lightChildren, attributes, styleLinks, nestedHost) {',
  );
  expect(code).toContain(
    'seedGeneratedElementHostProperties(__oeElementDescriptor.properties, props, attributes)',
  );
  // M11-2: a declared row with an attribute channel is projected from the seed
  // record (canonical attribute/type/default), so the wrapper merges the seed
  // pairs instead of forwarding only the caller's attributes.
  expect(code).toContain('const __oeHostAttrs = __oeHostProps.__oeHostAttributes;');
  expect(code).toContain('attributes: __oeHostAttrs === undefined ? attributes : __oeHostAttrs');
  expect(code).toContain('serializeGeneratedElementHtml');
  // The producer is content-only composition: no registration, no class static,
  // no namespace/runtime module-shape read.
  expect(code).not.toContain('customElements');
  expect(code).not.toContain('__partProgram');
  // The authored slot channel was really lowered (native named slot).
  expect(code).toContain('document.createElement("slot")');
});

test('the real generated page nests the ssr:true host with literal attributes and light children', async () => {
  const page = await readFixtureFile('app/components/page-interop-home.tsx');

  // The standard SSR shape: literal/static attributes on the generated host.
  expect(page).toContain('<interop-generated-ssr-card');
  expect(page).toContain(`title='a "b" <c>'`);
  expect(page).toContain(`note='<script>alert(1)</script>'`);
  expect(page).toContain("id='generated-ssr-host'");
  // The light child the DSD template's `<slot name='x'>` projects.
  expect(page).toContain(`<span slot='x'>light & child</span>`);
  // The island rides the generated client delivery graph like its siblings.
  expect(page).toContain("import '../islands/interop-generated-ssr-card.tsx'");
});

test('the real generated page compiles with the literal host attributes and light child', async () => {
  const pageSource = await readFixtureFile('app/components/page-interop-home.tsx');
  // The page is a generated function page (F16 class → function), so the
  // surviving lane compiles it like any island module.
  const compiled = compileGeneratedElementIfAdmitted(
    pageSource,
    'app/components/page-interop-home.tsx',
    { site: { tag: 'index-page' } },
  );
  expect(compiled).not.toBeNull();
  const code = compiled!.code;
  expect(code).toContain('root: "shadow-open"');
  // The authored literal/static attributes ARE the standard SSR input: they are
  // static template attributes carried as the nested host's attribute pairs, not
  // a fabricated dynamic property channel.
  const idAt = code.indexOf('.push(["id", "generated-ssr-host"]);');
  const titleAt = code.indexOf('.push(["title", "a \\"b\\" <c>"]);');
  const noteAt = code.indexOf('.push(["note", "<script>alert(1)</script>"]);');
  expect(idAt).toBeGreaterThan(-1);
  expect(titleAt).toBeGreaterThan(idAt);
  expect(noteAt).toBeGreaterThan(titleAt);
  expect(code).toContain('tag: "interop-generated-ssr-card"');
  // The light child is carried as the host call's kid pushes, slot channel first.
  expect(code).toContain('.push("<span");');
  expect(code).toContain('.push(" slot=\\"", escapeAttrValue("x"), "\\"");');
  expect(code).toContain('.push(escapeText("light & child"));');
});

test('the pre-M11 client-only generated host boundary is unchanged', async () => {
  const source = await readFixtureFile('app/islands/interop-generated-host.tsx');
  // ssr:false admission stays client-only; its entry bytes must not change.
  expect(source).toContain('ssr: false');
  const compiled = compileGeneratedElementIfAdmitted(
    source,
    'app/islands/interop-generated-host.tsx',
    {
      site: { tag: 'interop-generated-host' },
    },
  );
  expect(compiled).not.toBeNull();
  expect(compiled?.tag).toEqual('interop-generated-host');
  // A styleless client-only island is PRODUCERLESS: the emitter appends no
  // `<Name>__ssrHost` wrapper (emit.ts `producerlessClientOnly`) — the ssr:false
  // admission is exactly why the entry has no host producer to pair.
  expect(compiled?.ssrHostExport).toBeNull();
  expect(compiled!.code).not.toContain('__ssrHost');
  // The descriptor and its no-registration boundary are unchanged.
  expect(compiled!.code).toContain('root: "shadow-open"');
  expect(compiled!.code).toContain('properties: []');
  expect(compiled!.code).not.toContain('customElements.define');
});

/** The two delivered sheets of the real fixture: authored sidecar + shared component. */
const AUTHORED_SHEET = '/client/assets/8adb788950ca.css';
const SHARED_COMPONENT_SHEET = '/client/assets/3aac6aa3c2af.css';
const DELIVERED_SHEETS = [AUTHORED_SHEET, SHARED_COMPONENT_SHEET];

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

test('the intended two-link DSD delivery (authored + shared component sheet) is accepted', () => {
  const analysis = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion(DELIVERED_SHEETS),
    tag,
    DELIVERED_SHEETS,
  );
  expect(analysis.failures).toEqual([]);
  expect(analysis.markedHrefs).toEqual(DELIVERED_SHEETS);
  expect(analysis.insideTemplate).toBe(true);
});

test('the two-link DSD contract fails closed on every falsification of the rule', () => {
  // One link per delivered sheet: a duplicate is refused even at the right count.
  const duplicate = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([AUTHORED_SHEET, AUTHORED_SHEET]),
    tag,
    DELIVERED_SHEETS,
  );
  expect(
    duplicate.failures.some((failure) => failure.includes('duplicate marked stylesheet link')),
  ).toBe(true);

  // A link after `</template>` cannot reach the shadow tree: it is not inside.
  const outside = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([AUTHORED_SHEET], [SHARED_COMPONENT_SHEET]),
    tag,
    DELIVERED_SHEETS,
  );
  expect(outside.insideTemplate).toBe(false);
  expect(
    outside.failures.some((failure) => failure.includes('is not inside the DSD template')),
  ).toBe(true);

  // A missing link is never silently accepted.
  const missing = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([AUTHORED_SHEET]),
    tag,
    DELIVERED_SHEETS,
  );
  expect(
    missing.failures.some((failure) =>
      failure.includes('exactly one marked stylesheet link per delivered sheet'),
    ),
  ).toBe(true);

  // The seeded order is the intended contract (authored first, shared last).
  const swapped = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion([SHARED_COMPONENT_SHEET, AUTHORED_SHEET]),
    tag,
    DELIVERED_SHEETS,
  );
  expect(
    swapped.failures.some((failure) =>
      failure.includes("do not match the build's seeded delivery list"),
    ),
  ).toBe(true);

  // An unmarked link is not a DSD static-style carrier and does not count.
  const unmarked = analyzeGeneratedSsrStyleLinks(
    styleLinkRegion(DELIVERED_SHEETS).replace(' data-oe-static-styles', ''),
    tag,
    DELIVERED_SHEETS,
  );
  expect(
    unmarked.failures.some((failure) =>
      failure.includes('exactly one marked stylesheet link per delivered sheet'),
    ),
  ).toBe(true);

  // A tag the build seeded no row for is a delivery regression, not "nothing to check".
  const noSeed = analyzeGeneratedSsrStyleLinks(styleLinkRegion([]), tag, []);
  expect(noSeed.failures.some((failure) => failure.includes('seeded no style-link row'))).toBe(
    true,
  );
});

test('the generated-entry style-link seed is read as data and fails closed when malformed', () => {
  // The bundled entry also carries the setter's declaration: the reader must
  // select the CALL (array-literal argument), never the declaration.
  const entry =
    'function __setRequestTimeStyleSheetUrls(urls, islandEntries) { use(urls, islandEntries); }\n' +
    `__setRequestTimeStyleSheetUrls(${JSON.stringify([SHARED_COMPONENT_SHEET])}, ` +
    `${JSON.stringify([[tag, DELIVERED_SHEETS]])});`;
  const seed = extractRequestTimeStyleLinks(entry);
  expect(seed.componentSheets).toEqual([SHARED_COMPONENT_SHEET]);
  expect(seed.byTag.get(tag)).toEqual(DELIVERED_SHEETS);

  expect(() => extractRequestTimeStyleLinks('const unrelated = 1;')).toThrow(/not found/);
  expect(() => extractRequestTimeStyleLinks('__setRequestTimeStyleSheetUrls([], 3);')).toThrow();
  expect(() =>
    extractRequestTimeStyleLinks(
      `__setRequestTimeStyleSheetUrls([], ${JSON.stringify([
        [tag, DELIVERED_SHEETS],
        [tag, DELIVERED_SHEETS],
      ])});`,
    ),
  ).toThrow(/more than once/);
});
