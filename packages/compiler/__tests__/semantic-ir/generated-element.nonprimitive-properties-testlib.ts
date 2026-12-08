/**
 * Shared helpers for the non-primitive-property browser suite.
 *
 * Split out of `generated-element.nonprimitive-properties.browser.test.ts`
 * (Alpha18 wave 3b): the authored island source, Vite bundle builder and page
 * bootstrap live here once. Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_SHELL_SPECIFIER,
  type GeneratedElementSite,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/islands/np-card.tsx';

export const SITE: GeneratedElementSite = { tag: 'np-card' };

export const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "import { trustedHtml, type TrustedHtml } from '@openelement/element';\n" +
  'export const openElement = defineIslandConfig({\n' +
  "  hydrate: 'idle',\n" +
  "  root: 'shadow',\n" +
  '  properties: {\n' +
  "    events: { attribute: false, default: [{ id: 'seed', body: 'default-row' }] },\n" +
  "    model: { attribute: false, default: { title: 'untitled', rows: ['a'] } },\n" +
  "    articleHtml: { attribute: false, default: trustedHtml('<b>safe</b>') },\n" +
  '  },\n' +
  '});\n';

export const ISLAND_SOURCE = `${SIDECAR}
function NpCard(props: {
  events: Array<{ id: string; body: string }>;
  model: { title: string; rows: string[] };
  articleHtml: TrustedHtml;
}) {
  return (
    <section>
      <h2>{props.model.title}</h2>
      <ul>{props.events.map((entry) => <li key={entry.id}>{entry.body}</li>)}</ul>
    </section>
  );
}
export default NpCard;
`;

export interface PageRuntime {
  NpElement: CustomElementConstructor;
  NpCard__ssr: (props?: unknown, host?: unknown) => string;
  NpCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createNpCardRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
  trustedHtml: (html: string) => { readonly html: string };
}

declare global {
  interface Window {
    __oeNp: PageRuntime;
  }
}

export let browser: Browser;

export let tempDir = '';

export let bundleFile = '';

export async function buildBundle(dir: string, islandModule: string): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const leaf = join(dir, 'island.js');
  const shim = join(dir, 'runtime-shim.ts');
  const entry = join(dir, 'entry.ts');
  writeFileSync(leaf, islandModule);
  writeFileSync(
    shim,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `export { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, readEntryKeyMarker } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    entry,
    [
      `export { default as NpElement, NpCard__ssr, NpCard__ssrHost, createNpCardRecipe } from './island.js';`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      `export { trustedHtml } from ${JSON.stringify(join(element, 'core/security.ts'))};`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: {
      alias: {
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: shim,
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(element, 'compiled/generated-element/shell.ts'),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: '__oeNp', fileName: () => 'np.js' },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (
    output as Array<{ type: string; code?: string; moduleIds?: readonly string[] }>
  ).find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the non-primitive vertical produced no chunk');
  const file = join(dir, 'np.js');
  writeFileSync(file, chunk.code);
  return file;
}

export const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
`;

export async function openPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundleFile });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-np-'));
  const compiled = compileGeneratedElementIfAdmitted(ISLAND_SOURCE, FILE, { site: SITE });
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain('__oePropertyDefault0');
  expect(compiled!.code).toContain('resolveGeneratedElementProps');
  expect(compiled!.code).toContain('default: "\\u003Cb\\u003Esafe\\u003C/b\\u003E"');
  bundleFile = await buildBundle(tempDir, compiled!.code);
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}
