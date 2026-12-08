/**
 * Shared helpers for the 16b-LC lifecycle-hook browser suite.
 *
 * Split out of `generated-element.lifecycle.browser.test.ts` (Alpha18 wave 3b):
 * the authored lifecycle sources, the runtime shim, the Vite bundle builder and
 * the page bootstrap live here once; the suite keeps the assertions. Extracted
 * verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { createGeneratedElementSiteResolver } from '../../../router/src/vite/generated-element-site.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

export const ISLANDS_DIR = 'app/islands';

export const siteFor = createGeneratedElementSiteResolver(ISLANDS_DIR);

export function sidecar(properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    "  root: 'light',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

export const SIDECAR = sidecar('seed: { default: 0 }');

export const LIFECYCLE_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  SIDECAR +
  'function LifeCard(props: { seed: number }) {\n' +
  '  const setupRuns = (globalThis.__oeSetupRuns = (globalThis.__oeSetupRuns ?? 0) + 1);\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('connect-1');\n" +
  '    globalThis.__oeSnapshotAtConnect = snapshot;\n' +
  '    globalThis.__oeLiveSeedAtConnect = props.seed;\n' +
  '    return () => { globalThis.__oeJournal.push("cleanup-1"); };\n' +
  '  });\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('connect-2');\n" +
  '  });\n' +
  '  onDispose(() => {\n' +
  "    globalThis.__oeJournal.push('dispose');\n" +
  '  });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default LifeCard;\n';

export const NESTED_SIDECAR = sidecar('seed: { default: 0 }, showChild: { default: true }');

export const NESTED_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  NESTED_SIDECAR +
  'function Child(props: { seed: number }) {\n' +
  '  const setupRuns = (globalThis.__oeNestedSetupRuns = (globalThis.__oeNestedSetupRuns ?? 0) + 1);\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('child-connect');\n" +
  '    globalThis.__oeNestedSnapshotAtConnect = snapshot;\n' +
  "    return () => { globalThis.__oeJournal.push('child-cleanup'); };\n" +
  '  });\n' +
  '  onDispose(() => {\n' +
  "    globalThis.__oeJournal.push('child-dispose');\n" +
  '  });\n' +
  '  return <em className="nested-child">{snapshot}</em>;\n' +
  '}\n' +
  'function NestedHost(props: { seed: number; showChild: boolean }) {\n' +
  '  const rootSnapshot = props.seed;\n' +
  '  return (\n' +
  '    <span className="nested-root">\n' +
  '      <b>{rootSnapshot}</b>\n' +
  '      {props.showChild ? <Child seed={props.seed} /> : null}\n' +
  '    </span>\n' +
  '  );\n' +
  '}\n' +
  'export default NestedHost;\n';

export const NESTED_THROW_SOURCE =
  `import { onConnect } from '@openelement/element';\n` +
  NESTED_SIDECAR +
  'function Child(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('child-connect-1');\n" +
  "    return () => { globalThis.__oeJournal.push('child-cleanup-1'); };\n" +
  '  });\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('child-connect-2');\n" +
  "    throw new Error('nested onConnect boom');\n" +
  '  });\n' +
  '  return <em>{snapshot}</em>;\n' +
  '}\n' +
  'function NestedThrowHost(props: { seed: number; showChild: boolean }) {\n' +
  '  return <span>{props.showChild ? <Child seed={props.seed} /> : null}</span>;\n' +
  '}\n' +
  'export default NestedThrowHost;\n';

export const NESTED_SSR_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  NESTED_SIDECAR +
  'function Child(props: { seed: number }) {\n' +
  '  const setupRuns = (globalThis.__oeNestedSetupRuns = (globalThis.__oeNestedSetupRuns ?? 0) + 1);\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('child-connect');\n" +
  '    globalThis.__oeNestedSnapshotAtConnect = snapshot;\n' +
  "    return () => { globalThis.__oeJournal.push('child-cleanup'); };\n" +
  '  });\n' +
  "  onDispose(() => { globalThis.__oeJournal.push('child-dispose'); });\n" +
  '  return <em>{snapshot}</em>;\n' +
  '}\n' +
  'function NestedSsrHost(props: { seed: number; showChild: boolean }) {\n' +
  '  return <span><Child seed={props.seed} /></span>;\n' +
  '}\n' +
  'export default NestedSsrHost;\n';

export const CONNECT_THROW_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  SIDECAR +
  'function ThrowCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('connect-1');\n" +
  '    return () => { globalThis.__oeJournal.push("cleanup-1"); };\n' +
  '  });\n' +
  '  onConnect(() => {\n' +
  "    globalThis.__oeJournal.push('connect-2');\n" +
  "    throw new Error('onConnect boom');\n" +
  '  });\n' +
  '  onDispose(() => {\n' +
  "    globalThis.__oeJournal.push('dispose');\n" +
  '  });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default ThrowCard;\n';

export const CONNECTION_CLEANUP_THROW_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  SIDECAR +
  'function ConnCleanupCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {\n' +
  '    return () => { globalThis.__oeJournal.push("conn-cleanup-1"); };\n' +
  '  });\n' +
  '  onConnect(() => {\n' +
  '    return () => {\n' +
  '      globalThis.__oeJournal.push("conn-cleanup-2");\n' +
  "      throw new Error('connection cleanup boom');\n" +
  '    };\n' +
  '  });\n' +
  '  onDispose(() => { globalThis.__oeJournal.push("dispose"); });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default ConnCleanupCard;\n';

export const DISPOSE_CLEANUP_THROW_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  SIDECAR +
  'function DisposeCleanupCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => {});\n' +
  '  onDispose(() => { globalThis.__oeJournal.push("dispose-1"); });\n' +
  '  onDispose(() => {\n' +
  "    globalThis.__oeJournal.push('dispose-2');\n" +
  "    throw new Error('dispose boom');\n" +
  '  });\n' +
  '  onDispose(() => { globalThis.__oeJournal.push("dispose-3"); });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default DisposeCleanupCard;\n';

export const ENV_SOURCE =
  `import { onConnect, onDispose } from '@openelement/element';\n` +
  SIDECAR +
  'function EnvCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect((env) => {\n' +
  '    globalThis.__oeEnv.hosts.push(env.host);\n' +
  '    globalThis.__oeEnv.tags.push(env.host.tagName);\n' +
  '    globalThis.__oeEnv.connected.push(env.host.isConnected);\n' +
  '    globalThis.__oeEnv.aborted.push(env.signal.aborted);\n' +
  '    globalThis.__oeEnv.signals.push(env.signal);\n' +
  '    globalThis.__oeEnv.queried.push(env.host.querySelector("span") !== null);\n' +
  '    return () => {\n' +
  '      globalThis.__oeEnv.cleanupAborted.push(env.signal.aborted);\n' +
  '      globalThis.__oeEnv.cleanupSameSignal.push(env.signal === globalThis.__oeEnv.signals[0]);\n' +
  '    };\n' +
  '  });\n' +
  '  onDispose((env) => {\n' +
  '    globalThis.__oeEnv.disposeAborted.push(env.signal.aborted);\n' +
  '  });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default EnvCard;\n';

export const NESTED_ENV_SOURCE =
  `import { onConnect } from '@openelement/element';\n` +
  NESTED_SIDECAR +
  'function Child(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect((env) => {\n' +
  '    globalThis.__oeNestedEnv.hosts.push(env.host);\n' +
  '    globalThis.__oeNestedEnv.confirmed.push(env.host === globalThis.__oeNestedEnv.root);\n' +
  '    return () => { globalThis.__oeNestedEnv.cleanupAborted.push(env.signal.aborted); };\n' +
  '  });\n' +
  '  return <em className="nested-child">{snapshot}</em>;\n' +
  '}\n' +
  'function NestedHost(props: { seed: number; showChild: boolean }) {\n' +
  '  return (\n' +
  '    <span className="nested-root">\n' +
  '      <b>{props.seed}</b>\n' +
  '      {props.showChild ? <Child seed={props.seed} /> : null}\n' +
  '    </span>\n' +
  '  );\n' +
  '}\n' +
  'export default NestedHost;\n';

export const PROPERTY_CHANGE_SOURCE =
  `import { onPropertyChange } from '@openelement/element';\n` +
  SIDECAR +
  'function ChangeCard(props: { seed: number }) {\n' +
  '  onPropertyChange((event) => {\n' +
  '    event.states.add("changed");\n' +
  '    globalThis.__oeChangeJournal.push([event.name, event.value]);\n' +
  '    globalThis.__oeChangeHosts.push(event.host);\n' +
  '    globalThis.__oeChangeAborted.push(event.signal.aborted);\n' +
  '  });\n' +
  '  return <span className="seed">{props.seed}</span>;\n' +
  '}\n' +
  'export default ChangeCard;\n';

export const FORM_SHADOW_CHANGE_SOURCE =
  `import { onPropertyChange } from '@openelement/element';\n` +
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  "  root: 'shadow',\n" +
  '  formAssociated: true,\n' +
  "  properties: { seed: { default: 0 }, error: { default: '' } },\n" +
  '});\n' +
  'function FormShadowCard(props: { seed: number; error: string }) {\n' +
  '  onPropertyChange((event) => {\n' +
  '    globalThis.__oeFsJournal.push([event.name, event.value]);\n' +
  '  });\n' +
  '  return <p>{props.error}</p>;\n' +
  '}\n' +
  'export default FormShadowCard;\n';

export interface PageRuntime {
  GeneratedElement: CustomElementConstructor;
  __oeElementTag: string;
  [name: string]: unknown;
}

declare global {
  interface Window {
    __oeLifecycle: PageRuntime;
    __oeMain: PageRuntime;
    __oeThrow: PageRuntime;
    __oeConnCleanup: PageRuntime;
    __oeDisposeCleanup: PageRuntime;
    __oeTick: () => Promise<void>;
    __oeErrors: string[];
    __oeJournal: string[];
    __oeSetupRuns: number | undefined;
    __oeSnapshotAtConnect: number | undefined;
    __oeLiveSeedAtConnect: number | undefined;
    __oeEnv: {
      hosts: HTMLElement[];
      tags: string[];
      connected: boolean[];
      aborted: boolean[];
      signals: AbortSignal[];
      queried: boolean[];
      cleanupAborted: boolean[];
      cleanupSameSignal: boolean[];
      disposeAborted: boolean[];
    };
    __oeNestedEnv: {
      root: HTMLElement;
      hosts: HTMLElement[];
      confirmed: boolean[];
      cleanupAborted: boolean[];
    };
    __oeChangeJournal: Array<[string, unknown]>;
    __oeChangeHosts: HTMLElement[];
    __oeChangeAborted: boolean[];
  }
}

export let browser: Browser;

export let nestedTag = '';

export let nestedBundle = '';

export let nestedThrowTag = '';

export let nestedThrowBundle = '';

export let nestedSsrBundle = '';

export let nestedSsrTag = '';

export let tempDir = '';

export let mainBundle = '';

export let throwBundle = '';

export let connCleanupBundle = '';

export let disposeCleanupBundle = '';

export let mainTag = '';

export let throwTag = '';

export let connCleanupTag = '';

export let disposeCleanupTag = '';

export let envBundle = '';

export let envTag = '';

export let nestedEnvBundle = '';

export let nestedEnvTag = '';

export let changeBundle = '';

export let changeTag = '';

export const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
  window.__oeErrors = [];
  window.__oeJournal = [];
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

export function runtimeShimSource(): string {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  return [
    `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
    `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
    `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
    `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
    `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
    `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
    `export const { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, leafRuntimeError, readEntryKeyMarker } = claimInvariants;`,
    `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
    `export const { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } = markers;`,
    `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
    `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
    `export { abortInstancePass, beginInstancePass, endInstancePass, joinInstancePass, releaseChildInstance, releaseRetainedChildren, releaseUnderStructuralScope, retainChildInstance } from ${JSON.stringify(join(runtime, 'instance-ledger.ts'))};`,
    `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
    `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
    `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
    '',
  ].join('\n');
}

export async function buildBundle(
  dir: string,
  islandModule: string,
  name: string,
  globalName: string,
  component: string,
): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const island = join(dir, `${name}-island.js`);
  const shim = join(dir, `${name}-runtime-shim.ts`);
  const entry = join(dir, `${name}-entry.ts`);
  writeFileSync(island, islandModule);
  writeFileSync(shim, runtimeShimSource());
  const ssrExport = new RegExp(`export function (${component}__ssr)\\(`).exec(islandModule);
  const entryLines = [
    `export { default as GeneratedElement } from './${name}-island.js';`,
    `export { __oeElementTag } from './${name}-island.js';`,
    ...(ssrExport === null ? [] : [`export { ${ssrExport[1]} } from './${name}-island.js';`]),
    '',
  ];
  writeFileSync(entry, entryLines.join('\n'));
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
        name: globalName,
        fileName: () => `${name}.js`,
      },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (output as Array<{ type: string; code?: string }>).find(
    (item) => item.type === 'chunk',
  );
  if (chunk?.code === undefined) throw new Error(`the ${name} bundle produced no chunk`);
  const file = join(dir, `${name}.js`);
  writeFileSync(file, chunk.code);
  return file;
}

export function compileIsland(
  name: string,
  source: string,
): { code: string; tag: string; component: string } {
  const file = `${ISLANDS_DIR}/${name}.tsx`;
  const site = siteFor(file);
  expect(site).not.toBeNull();
  const compiled = compileGeneratedElementIfAdmitted(source, file, { site: site! });
  expect(compiled).not.toBeNull();
  return { code: compiled!.code, tag: compiled!.tag, component: compiled!.component };
}

export async function openPage(bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-lc-hooks-'));
  const main = compileIsland('lifecycle-hooks', LIFECYCLE_SOURCE);
  mainTag = main.tag;
  mainBundle = await buildBundle(tempDir, main.code, 'main', '__oeLifecycle', main.component);
  const thrown = compileIsland('lifecycle-connect-throw', CONNECT_THROW_SOURCE);
  throwTag = thrown.tag;
  throwBundle = await buildBundle(tempDir, thrown.code, 'throw', '__oeThrow', thrown.component);
  const connCleanup = compileIsland(
    'lifecycle-conn-cleanup-throw',
    CONNECTION_CLEANUP_THROW_SOURCE,
  );
  connCleanupTag = connCleanup.tag;
  connCleanupBundle = await buildBundle(
    tempDir,
    connCleanup.code,
    'conn-cleanup',
    '__oeConnCleanup',
    connCleanup.component,
  );
  const disposeCleanup = compileIsland(
    'lifecycle-dispose-cleanup-throw',
    DISPOSE_CLEANUP_THROW_SOURCE,
  );
  disposeCleanupTag = disposeCleanup.tag;
  disposeCleanupBundle = await buildBundle(
    tempDir,
    disposeCleanup.code,
    'dispose-cleanup',
    '__oeDisposeCleanup',
    disposeCleanup.component,
  );
  const nested = compileIsland('lifecycle-nested-browser', NESTED_SOURCE);
  nestedTag = nested.tag;
  nestedBundle = await buildBundle(tempDir, nested.code, 'nested', '__oeNested', nested.component);
  const nestedThrow = compileIsland('lifecycle-nested-throw-browser', NESTED_THROW_SOURCE);
  nestedThrowTag = nestedThrow.tag;
  nestedThrowBundle = await buildBundle(
    tempDir,
    nestedThrow.code,
    'nested-throw',
    '__oeNestedThrow',
    nestedThrow.component,
  );
  const nestedSsr = compileIsland('lifecycle-nested-ssr-browser', NESTED_SSR_SOURCE);
  nestedSsrTag = nestedSsr.tag;
  nestedSsrBundle = await buildBundle(
    tempDir,
    nestedSsr.code,
    'nested-ssr',
    '__oeNestedSsr',
    nestedSsr.component,
  );
  const env = compileIsland('lifecycle-env-browser', ENV_SOURCE);
  envTag = env.tag;
  envBundle = await buildBundle(tempDir, env.code, 'env', '__oeEnvCard', env.component);
  const nestedEnv = compileIsland('lifecycle-nested-env-browser', NESTED_ENV_SOURCE);
  nestedEnvTag = nestedEnv.tag;
  nestedEnvBundle = await buildBundle(
    tempDir,
    nestedEnv.code,
    'nested-env',
    '__oeNestedEnvCard',
    nestedEnv.component,
  );
  const change = compileIsland('lifecycle-property-change-browser', PROPERTY_CHANGE_SOURCE);
  changeTag = change.tag;
  changeBundle = await buildBundle(
    tempDir,
    change.code,
    'property-change',
    '__oeChangeCard',
    change.component,
  );
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}
