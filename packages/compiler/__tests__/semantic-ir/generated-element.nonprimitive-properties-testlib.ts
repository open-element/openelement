/**
 * Shared helpers for the non-primitive-property browser suite.
 *
 * Split out of `generated-element.nonprimitive-properties.browser.test.ts`
 * (Alpha18 wave 3b): the authored island source, Vite bundle builder and page
 * bootstrap live here once. Extracted verbatim.
 */

import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { type GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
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

  const leaf = join(dir, 'island.js');
  const entry = join(dir, 'entry.ts');
  writeFileSync(leaf, islandModule);
  writeFileSync(
    entry,
    [
      `export { default as NpElement, NpCard__ssr, NpCard__ssrHost, createNpCardRecipe } from './island.js';`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      `export { trustedHtml } from ${JSON.stringify(join(element, 'core/security.ts'))};`,
      '',
    ].join('\n'),
  );
  const chunk = await buildGeneratedChunk(dir, entry, '__oeNp');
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
