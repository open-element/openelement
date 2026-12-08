/**
 * Shared helpers for the M09-2a/M09-2e/F16 shadow-authoring browser suite.
 *
 * Split out of `generated-element.shadow-authoring.browser.test.ts` (Alpha18
 * wave 3b): the authored island sources, Vite bundle builder and page bootstrap
 * live here once. Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { typescriptParser } from '../../src/internal/compiler/semantic-core/parse-module.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  GENERATED_ELEMENT_SHELL_SPECIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { generateElementModule } from '../../src/internal/compiler/semantic-ir/generated-element/emit.ts';
import { readIslandRoot } from '../../src/internal/compiler/semantic-ir/generated-element/site.ts';
import { createGeneratedElementSiteResolver } from '../../../router/src/vite/generated-element-site.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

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

export const LIVE_SOURCE = `${SIDECAR}
function LiveCard(props) {
  return <section><p id="live">{props.label}</p></section>;
}
export default LiveCard;
`;

export interface PageRuntime {
  GeneratedElement: CustomElementConstructor;
  ProfileCard__ssr: () => string;
  ProfileCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  LiveCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createLiveCardRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
  StyledElement: CustomElementConstructor;
  StyledCard__ssrHost: (
    props: unknown,
    lightChildren?: string,
    attributes?: readonly (readonly [string, string])[],
    styleLinks?: readonly string[],
  ) => string;
  DirectoryElement: CustomElementConstructor;
  DirectoryCard__ssrHost: (
    props: unknown,
    lightChildren?: string,
    attributes?: readonly (readonly [string, string])[],
    styleLinks?: readonly string[],
  ) => string;
  StyledDirectoryElement: CustomElementConstructor;
  StyledDirectoryCard__ssrHost: (
    props: unknown,
    lightChildren?: string,
    attributes?: readonly (readonly [string, string])[],
    styleLinks?: readonly string[],
  ) => string;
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
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const leafStatic = join(dir, 'static.js');
  const leafLive = join(dir, 'live.js');
  const leafStyled = join(dir, 'styled.js');
  const leafDirectory = join(dir, 'directory.js');
  const leafStyledDirectory = join(dir, 'styled-directory.js');
  const shim = join(dir, 'runtime-shim.ts');
  const entry = join(dir, 'entry.ts');
  writeFileSync(leafStatic, staticModule);
  writeFileSync(leafLive, liveModule);
  writeFileSync(leafStyled, styledModule);
  writeFileSync(leafDirectory, directoryModule);
  writeFileSync(leafStyledDirectory, styledDirectoryModule);
  writeFileSync(
    shim,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export const { assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, leafClaimMismatch } = claimInvariants;`,
      `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export const { emitComment, MARKERS, markerText, rangeMarker, textSlotMarker } = markers;`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    entry,
    [
      `export { default as GeneratedElement, ProfileCard__ssr, ProfileCard__ssrHost } from './static.js';`,
      `export { LiveCard__ssrHost, createLiveCardRecipe } from './live.js';`,
      `export { default as StyledElement, StyledCard__ssrHost } from './styled.js';`,
      `export { default as DirectoryElement, DirectoryCard__ssrHost } from './directory.js';`,
      `export { default as StyledDirectoryElement, StyledDirectoryCard__ssrHost } from './styled-directory.js';`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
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
      lib: {
        entry,
        formats: ['iife'],
        name: '__oeVertical',
        fileName: () => 'shadow-authoring.js',
      },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (
    output as Array<{ type: string; code?: string; moduleIds?: readonly string[] }>
  ).find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the shadow vertical bundle produced no chunk');
  const file = join(dir, 'shadow-authoring.js');
  writeFileSync(file, chunk.code);
  return { file, moduleIds: (chunk.moduleIds ?? []).map((id) => id.replaceAll('\\', '/')) };
}

export function frontModule(source: string, id: string): FunctionModelModule {
  const front = compileFunctionModule(source, id, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  return front.module!;
}

export function laneReadRoot(
  source: string,
  id: string,
): 'light' | 'shadow-open' | 'shadow-closed' | undefined {
  const read = readIslandRoot(typescriptParser.parseModule(source, id).sourceFile);
  expect(read.kind).toBe('root');
  return read.kind === 'root' ? read.root : undefined;
}

export function siteFor(id: string): { tag: string } {
  const resolver = createGeneratedElementSiteResolver(ISLANDS_DIR);
  const site = resolver(id);
  expect(site).not.toBeNull();
  return site!;
}

export const PAGE_SETUP = `
  window.__oeProbe = { attachShadowCalls: 0 };
  const originalAttach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    window.__oeProbe.attachShadowCalls += 1;
    return originalAttach.call(this, init);
  };
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
  window.__oeObserve = (target) => {
    const records = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    return { records, stop: () => { records.push(...observer.takeRecords()); observer.disconnect(); } };
  };
`;

export async function openPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundleFile });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-2a-'));
  const staticSite = siteFor(STATIC_ID);
  const staticCompiled = compileGeneratedElementIfAdmitted(STATIC_SOURCE, STATIC_ID, {
    site: staticSite,
  });
  expect(staticCompiled).not.toBeNull();
  expect(staticCompiled!.code).toContain(
    'export function ProfileCard__ssrHost(props, lightChildren, attributes, styleLinks, nestedHost) {',
  );

  // The refresh island's root is read from the sidecar by the SAME reader the
  // lane uses; the lane itself refuses the props parameter (asserted below).
  const liveSite = siteFor(LIVE_ID);
  const liveRoot = laneReadRoot(LIVE_SOURCE, LIVE_ID);
  expect(liveRoot).toBe('shadow-open');
  const live = generateElementModule(frontModule(LIVE_SOURCE, LIVE_ID), liveSite, {
    rootComponent: 'LiveCard',
    root: liveRoot,
  });
  expect(live.diagnostics, live.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  expect(live.module).toContain(
    'export function LiveCard__ssrHost(props, lightChildren, attributes, styleLinks, nestedHost) {',
  );

  const styled = compileGeneratedElementIfAdmitted(STYLED_SOURCE, STYLED_ID, {
    site: { tag: 'styled-card' },
  });
  expect(styled).not.toBeNull();
  expect(styled!.code).toContain(
    'export function StyledCard__ssrHost(props, lightChildren, attributes, styleLinks, nestedHost) {',
  );

  // F16: the directory root keeps the claim's fast path even without a
  // `styles` declaration, and the lifted link is skipped by the directory
  // consumer. The emitted claim must therefore call the M07b pair, not fall
  // back to the general walk.
  const directorySite = siteFor(DIRECTORY_ID);
  const directory = compileGeneratedElementIfAdmitted(DIRECTORY_SOURCE, DIRECTORY_ID, {
    site: directorySite,
  });
  expect(directory).not.toBeNull();
  expect(directory!.code).toContain(
    'export function DirectoryCard__ssrHost(props, lightChildren, attributes, styleLinks, nestedHost) {',
  );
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
      staticCompiled!.code,
      live.module!,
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
