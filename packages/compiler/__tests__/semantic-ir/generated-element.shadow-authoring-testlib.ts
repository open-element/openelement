/**
 * Shared helpers for the M09-2a/M09-2e/F16 shadow-authoring browser suite.
 *
 * Split out of `generated-element.shadow-authoring.browser.test.ts` (Alpha18
 * wave 3b): the authored island sources, Vite bundle builder and page bootstrap
 * live here once.
 */

import { SHADOW_PROBE, useBrowserPages } from './testlib/generated-element-browser.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { bundleSsrIsland, buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { type NestedHostExpander } from '../../../element/src/internal/compiled/runtime/nested-host.ts';
import { createGeneratedElementSiteResolver } from '../../../router/src/vite/generated-element-site.ts';

export const ISLANDS_DIR = 'app/islands';

export const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow' });\n";

export const STATIC_ID = `${ISLANDS_DIR}/profile-card.tsx`;

export const STATIC_SOURCE = `${SIDECAR}
function ProfileCard() {
  return <section><slot name="title"></slot><p id="panel">hello</p></section>;
}
export default ProfileCard;
`;

export const STYLED_ID = `${ISLANDS_DIR}/styled-card.tsx`;

export const STYLED_SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow', styles: ['./styled-card.css'] });\n";

export const STYLED_SOURCE = `${STYLED_SIDECAR}
function StyledCard() {
  return <section><p id="styled">styled</p></section>;
}
export default StyledCard;
`;

export const DIRECTORY_ID = `${ISLANDS_DIR}/directory-card.tsx`;

export const DIRECTORY_SOURCE = `${SIDECAR}
function DirectoryCard() {
  return (
    <>
      <div id="dir-a">a</div>
      <div id="dir-b">b</div>
    </>
  );
}
export default DirectoryCard;
`;

export const STYLED_DIRECTORY_ID = `${ISLANDS_DIR}/styled-directory-card.tsx`;

export const STYLED_DIRECTORY_SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'idle',
  root: 'shadow',
  styles: ['./styled-directory-card.css'],
});
function StyledDirectoryCard() {
  return (
    <>
      <div id="sdir-a">a</div>
      <div id="sdir-b">b</div>
    </>
  );
}
export default StyledDirectoryCard;
`;

export const LIVE_ID = `${ISLANDS_DIR}/live-card.tsx`;

export const LIVE_SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'idle',
  root: 'shadow',
  properties: { label: { default: '' } },
});
export default function LiveCard(props: { label: string }) {
  return <section><p id="live">{props.label}</p></section>;
}
`;

type ShadowHostProducer = (
  props: unknown,
  lightChildren?: string,
  attributes?: readonly (readonly [string, string])[],
  styleLinks?: readonly string[],
  nestedHost?: NestedHostExpander,
) => string;

export interface PageRuntime {
  GeneratedElement: CustomElementConstructor;
  ProfileCard__ssrHost: ShadowHostProducer;
  LiveElement: CustomElementConstructor;
  LiveCard__ssrHost: ShadowHostProducer;
  StyledElement: CustomElementConstructor;
  StyledCard__ssrHost: ShadowHostProducer;
  DirectoryElement: CustomElementConstructor;
  DirectoryCard__ssrHost: ShadowHostProducer;
  StyledDirectoryElement: CustomElementConstructor;
  StyledDirectoryCard__ssrHost: ShadowHostProducer;
}

declare global {
  interface Window {
    __oeVertical: PageRuntime;
  }
}

export let browser: Browser;

export let tempDir = '';

export let bundleFile = '';

export interface BundleResult {
  readonly file: string;
  readonly moduleIds: readonly string[];
}

export async function buildBundle(
  dir: string,
  staticModule: string,
  liveModule: string,
  styledModule: string,
  directoryModule: string,
  styledDirectoryModule: string,
): Promise<BundleResult> {
  const leafStatic = join(dir, 'static.js');
  const leafLive = join(dir, 'live.js');
  const leafStyled = join(dir, 'styled.js');
  const leafDirectory = join(dir, 'directory.js');
  const leafStyledDirectory = join(dir, 'styled-directory.js');
  const entry = join(dir, 'entry.ts');
  writeFileSync(leafStatic, staticModule);
  writeFileSync(leafLive, liveModule);
  writeFileSync(leafStyled, styledModule);
  writeFileSync(leafDirectory, directoryModule);
  writeFileSync(leafStyledDirectory, styledDirectoryModule);
  writeFileSync(
    entry,
    [
      `export { default as GeneratedElement, ProfileCard__ssrHost } from './static.js';`,
      `export { default as LiveElement, LiveCard__ssrHost } from './live.js';`,
      `export { default as StyledElement, StyledCard__ssrHost } from './styled.js';`,
      `export { default as DirectoryElement, DirectoryCard__ssrHost } from './directory.js';`,
      `export { default as StyledDirectoryElement, StyledDirectoryCard__ssrHost } from './styled-directory.js';`,
      '',
    ].join('\n'),
  );
  const chunk = await buildGeneratedChunk(dir, entry, '__oeVertical');
  const file = join(dir, 'shadow-authoring.js');
  writeFileSync(file, chunk.code);
  return { file, moduleIds: (chunk.moduleIds ?? []).map((id) => id.replaceAll('\\', '/')) };
}

export function siteFor(id: string): { tag: string } {
  const resolver = createGeneratedElementSiteResolver(ISLANDS_DIR);
  const site = resolver(id);
  expect(site).not.toBeNull();
  return site!;
}

const PAGE_SETUP = `${SHADOW_PROBE}
  window.__oeObserve = (target) => {
    const records = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    return { records, stop: () => { records.push(...observer.takeRecords()); observer.disconnect(); } };
  };
`;

export function useAuthoredShadowIsland(
  id: string,
  source: string,
  name: string,
  globalName: string,
) {
  const newPage = useBrowserPages();
  const site = siteFor(id);
  let code: string;
  let bundle: string;
  beforeAll(async () => {
    const compiled = compileGeneratedElementIfAdmitted(source, id, { site });
    expect(compiled).not.toBeNull();
    code = compiled!.code;
    bundle = await bundleSsrIsland(compiled!, globalName, 'iife', [
      `export { default as GeneratedElement, ${name}__ssr, ${name}__ssrHost, create${name}Recipe } from './island.js';`,
      `export { createGeneratedElementClass, serializeGeneratedElementHtml } from '${GENERATED_ELEMENT_SHELL_SPECIFIER}';`,
    ]);
  }, 180_000);

  return {
    tag: site.tag,
    get code() {
      return code;
    },
    async openPage() {
      return preparePage(await newPage(chromium), { content: bundle });
    },
  };
}

export async function openPage(): Promise<Page> {
  return preparePage(await browser.newPage(), { path: bundleFile });
}

async function preparePage(page: Page, script: { path: string } | { content: string }) {
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag(script);
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-2a-'));
  const staticSite = siteFor(STATIC_ID);
  const staticCompiled = compileGeneratedElementIfAdmitted(STATIC_SOURCE, STATIC_ID, {
    site: staticSite,
  });
  const live = compileGeneratedElementIfAdmitted(LIVE_SOURCE, LIVE_ID, {
    site: siteFor(LIVE_ID),
  });
  if (staticCompiled === null || live === null) {
    throw new Error('the static and live shadow fixtures must compile');
  }

  const styled = compileGeneratedElementIfAdmitted(STYLED_SOURCE, STYLED_ID, {
    site: { tag: 'styled-card' },
  });

  // F16: the directory root keeps the claim's fast path even without a
  // `styles` declaration, and the lifted link is skipped by the directory
  // consumer. The emitted claim must therefore call the M07b pair, not fall
  // back to the general walk.
  const directorySite = siteFor(DIRECTORY_ID);
  const directory = compileGeneratedElementIfAdmitted(DIRECTORY_SOURCE, DIRECTORY_ID, {
    site: directorySite,
  });
  expect(directory!.code).toContain('openStaticSiblingDirectory(');
  expect(directory!.code).toContain('...(styleLinks === undefined ? {} : { styleLinks }),');
  const styledDirectory = compileGeneratedElementIfAdmitted(
    STYLED_DIRECTORY_SOURCE,
    STYLED_DIRECTORY_ID,
    { site: siteFor(STYLED_DIRECTORY_ID) },
  );
  expect(styledDirectory).not.toBeNull();
  expect(styledDirectory!.code).toContain('openStaticSiblingDirectory(');
  expect(styledDirectory!.code).toContain('OEIR_LEAF_MISSING_VALUE: styleLinks');
  bundleFile = (
    await buildBundle(
      tempDir,
      staticCompiled.code,
      live.code,
      styled!.code,
      directory!.code,
      styledDirectory!.code,
    )
  ).file;
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}
