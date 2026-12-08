/**
 * Shared helpers for the generated-element root-instance browser suite.
 *
 * Split out of `generated-element.root-instance.browser.test.ts` (Alpha18
 * wave 3b): the authored island sources, bundle builders and page probes live
 * here once. Extracted verbatim.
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

export const ISLAND_ID = `${ISLANDS_DIR}/seed-card.tsx`;

export const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  "  root: 'light',\n" +
  '  properties: {\n' +
  '    seed: { default: 0 },\n' +
  "    label: { default: 'null' },\n" +
  '  },\n' +
  '});\n';

export const SIDECAR_SHOW =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  "  root: 'light',\n" +
  '  properties: {\n' +
  '    seed: { default: 0 },\n' +
  "    label: { default: 'null' },\n" +
  '    show: { default: false },\n' +
  '  },\n' +
  '});\n';

export const SEED_SOURCE =
  SIDECAR +
  'function SeedCard(props: { seed: number; label: string }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  const parsed = JSON.parse(props.label);\n' +
  '  const missing = (props.label as any).nope;\n' +
  '  return <span className="seed">{snapshot}{missing}</span>;\n' +
  '}\n' +
  'export default SeedCard;\n';

export const NESTED_SOURCE =
  SIDECAR +
  'function Child(props: { seed: number }) {\n' +
  '  const childSnapshot = props.seed;\n' +
  '  return <em className="child">{childSnapshot}</em>;\n' +
  '}\n' +
  'function SeedHost(props: { seed: number; label: string }) {\n' +
  '  const rootSnapshot = props.seed;\n' +
  '  return (\n' +
  '    <span className="root">\n' +
  '      <b className="root-value">{rootSnapshot}</b>\n' +
  '      <Child seed={props.seed} />\n' +
  '    </span>\n' +
  '  );\n' +
  '}\n' +
  'export default SeedHost;\n';

export const CONDITION_SOURCE =
  SIDECAR_SHOW +
  'function Child(props: { seed: number }) {\n' +
  '  const childSnapshot = props.seed;\n' +
  '  return <em className="child">{childSnapshot}</em>;\n' +
  '}\n' +
  'function ConditionHost(props: { seed: number; label: string; show: boolean }) {\n' +
  '  const rootSnapshot = props.seed;\n' +
  '  return (\n' +
  '    <span className="root">\n' +
  '      <b className="root-value">{rootSnapshot}</b>\n' +
  '      {props.show ? <Child seed={props.seed} /> : <i className="off">off</i>}\n' +
  '    </span>\n' +
  '  );\n' +
  '}\n' +
  'export default ConditionHost;\n';

export const DEPTH2_SOURCE =
  SIDECAR +
  'function Grand(props: { seed: number }) {\n' +
  '  const grandSnapshot = props.seed;\n' +
  '  return <u className="grand">{grandSnapshot}</u>;\n' +
  '}\n' +
  'function Child(props: { seed: number }) {\n' +
  '  const childSnapshot = props.seed;\n' +
  '  return (\n' +
  '    <em className="child">\n' +
  '      <b className="child-value">{childSnapshot}</b>\n' +
  '      <Grand seed={props.seed} />\n' +
  '    </em>\n' +
  '  );\n' +
  '}\n' +
  'function DepthHost(props: { seed: number; label: string }) {\n' +
  '  const rootSnapshot = props.seed;\n' +
  '  return (\n' +
  '    <span className="root">\n' +
  '      <b className="root-value">{rootSnapshot}</b>\n' +
  '      <Child seed={props.seed} />\n' +
  '    </span>\n' +
  '  );\n' +
  '}\n' +
  'export default DepthHost;\n';

export interface PageRuntime {
  GeneratedElement: CustomElementConstructor;
}

declare global {
  interface Window {
    __oeRootInstance: PageRuntime;
    __oeTick: () => Promise<void>;
    __oeErrors: string[];
    /** Test-only observation of real generated `<Name>__setup` invocations. */
    __oeSetupCounts: Record<string, number>;
    /** Test-only observation of real per-connect scope cleanups. */
    __oeConnects: Record<string, number>;
    /** Test-only switch read by the instrumented child body. */
    __oeFailChildMount: boolean;
    /** Test-only switch read by the instrumented setup factory. */
    __oeFailSetupCleanup: boolean;
  }
}

export let browser: Browser;

export let tempDir = '';

export let seedBundle = '';

export let nestedBundle = '';

export let conditionBundle = '';

export let depth2Bundle = '';

export let seedTag = '';

export let nestedTag = '';

export let conditionTag = '';

export let depth2Tag = '';

export const NESTED_INSTRUMENTED_ID = `${ISLANDS_DIR}/nested-instrumented.tsx`;

export const CONDITION_ID = `${ISLANDS_DIR}/nested-condition.tsx`;

export const DEPTH2_ID = `${ISLANDS_DIR}/nested-depth2.tsx`;

export const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
  window.__oeErrors = [];
  window.__oeSetupCounts = {};
  window.__oeConnects = {};
  window.__oeFailChildMount = false;
  window.__oeFailSetupCleanup = false;
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

export interface InstrumentOptions {
  /** Count real `<Name>__setup` invocations. */
  readonly setupCounts?: boolean;
  /** Count a real per-connect cleanup on the mount/claim scope. */
  readonly connectLifetimes?: boolean;
  /** Let the test register a throwing setup cleanup via a window switch. */
  readonly throwingSetupCleanup?: boolean;
  /** Let the test fail the child mount/claim via a window switch. */
  readonly failChildMount?: boolean;
  /**
   * Count setup evaluations of a LEGACY body (no `<Name>__setup` factory):
   * the inline initializers run once in the mount body and once in the claim
   * body, so both are counted at their start.
   */
  readonly legacySetupCounts?: boolean;
}

export const SAFE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function assertSafeIdentifier(value: string): string {
  if (!SAFE_IDENTIFIER.test(value)) {
    throw new Error(`the harness only interpolates identifiers, got ${JSON.stringify(value)}`);
  }
  return value;
}

export function injectAfterSignature(
  source: string,
  fnName: string,
  lines: readonly string[],
): string {
  const header = `function ${fnName}(`;
  const index = source.indexOf(header);
  if (index < 0) throw new Error(`the generated module has no ${fnName} function`);
  if (source.indexOf(header, index + 1) >= 0) {
    throw new Error(`the generated module has more than one ${fnName} function`);
  }
  const lineEnd = source.indexOf('\n', index);
  return `${source.slice(0, lineEnd)}\n${lines.map((line) => `  ${line}`).join('\n')}${source.slice(lineEnd)}`;
}

export function instrumentModule(
  code: string,
  component: string,
  options: InstrumentOptions,
): string {
  let out = code;
  // `safeComponent` is an IDENTIFIER (assertSafeIdentifier), so every probe
  // line interpolates it as a property name directly — an identifier cannot
  // terminate a string or introduce a call, which is the injection-proof
  // shape this harness builds from (no string-literal interpolation at all).
  const safeComponent = assertSafeIdentifier(component);
  const setupLines: string[] = [];
  if (options.setupCounts) {
    setupLines.push(
      `window.__oeSetupCounts.${safeComponent} = (window.__oeSetupCounts.${safeComponent} ?? 0) + 1;`,
    );
  }
  if (options.throwingSetupCleanup) {
    setupLines.push(
      `if (window.__oeFailSetupCleanup) __oe_owner.add(() => { throw new Error("child cleanup boom"); });`,
    );
  }
  if (setupLines.length > 0) {
    out = injectAfterSignature(out, `${safeComponent}__setup`, setupLines);
  }
  const mountLines: string[] = [];
  if (options.legacySetupCounts) {
    mountLines.push(
      `window.__oeSetupCounts.${safeComponent} = (window.__oeSetupCounts.${safeComponent} ?? 0) + 1;`,
    );
  }
  if (options.connectLifetimes) {
    mountLines.push(
      `window.__oeConnects.${safeComponent} = (window.__oeConnects.${safeComponent} ?? 0) + 1;`,
      `__oe_scope.add(() => { window.__oeConnects.${safeComponent} -= 1; });`,
    );
  }
  if (options.failChildMount) {
    mountLines.push(`if (window.__oeFailChildMount) throw new Error("child mount boom");`);
  }
  if (mountLines.length > 0) {
    out = injectAfterSignature(out, `${safeComponent}__mount`, mountLines);
    if (out.includes(`function ${safeComponent}__claim(`)) {
      out = injectAfterSignature(out, `${safeComponent}__claim`, mountLines);
    }
  }
  return out;
}

export async function buildBundle(
  dir: string,
  islandModule: string,
  name: string,
): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const island = join(dir, `${name}-island.js`);
  const shim = join(dir, `${name}-runtime-shim.ts`);
  const entry = join(dir, `${name}-entry.ts`);
  writeFileSync(island, islandModule);
  writeFileSync(
    shim,
    [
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
      // 16b-LC retained-child depth-1 nested retention: the generated root pass bracket and
      // the ref-site retain/release text import this surface.
      `export { abortInstancePass, beginInstancePass, endInstancePass, joinInstancePass, releaseChildInstance, releaseRetainedChildren, releaseUnderStructuralScope, retainChildInstance } from ${JSON.stringify(join(runtime, 'instance-ledger.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      '',
    ].join('\n'),
  );
  writeFileSync(entry, `export { default as GeneratedElement } from './${name}-island.js';\n`);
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
      lib: { entry, formats: ['iife'], name: '__oeRootInstance', fileName: () => `${name}.js` },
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

export function compileIsland(id: string, source: string): { code: string; tag: string } {
  const site = createGeneratedElementSiteResolver(ISLANDS_DIR)(id);
  expect(site).not.toBeNull();
  const compiled = compileGeneratedElementIfAdmitted(source, id, { site: site! });
  expect(compiled).not.toBeNull();
  return { code: compiled!.code, tag: site!.tag };
}

export async function openPage(bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-t3-root-instance-'));
  const seed = compileIsland(ISLAND_ID, SEED_SOURCE);
  seedTag = seed.tag;
  seedBundle = await buildBundle(tempDir, seed.code, 'seed');
  // T1/T2: the same direct-hostless-child module, instrumented so the REAL
  // `<Child>__setup` count and the REAL per-connect scope cleanup are observable
  // (test-only observation lines; runtime semantics untouched).
  const nestedInstrumented = compileIsland(NESTED_INSTRUMENTED_ID, NESTED_SOURCE);
  nestedTag = nestedInstrumented.tag;
  nestedBundle = await buildBundle(
    tempDir,
    instrumentModule(nestedInstrumented.code, 'Child', {
      setupCounts: true,
      connectLifetimes: true,
      failChildMount: true,
    }),
    'nested',
  );
  // T2/T3: conditional direct child (branch boundary exercises R1/R2/R5 and the
  // per-connect lifetime). One bundle covers the setup-count, throwing-cleanup
  // and failed-construction rows through window switches.
  const condition = compileIsland(CONDITION_ID, CONDITION_SOURCE);
  conditionTag = condition.tag;
  conditionBundle = await buildBundle(
    tempDir,
    instrumentModule(condition.code, 'Child', {
      setupCounts: true,
      connectLifetimes: true,
      throwingSetupCleanup: true,
      failChildMount: true,
    }),
    'condition',
  );
  // T5: depth >= 2 retention — the grandchild is retained too, so BOTH bodies
  // own a setup factory and the counter observes real `__setup` invocations.
  const depth2 = compileIsland(DEPTH2_ID, DEPTH2_SOURCE);
  depth2Tag = depth2.tag;
  depth2Bundle = await buildBundle(
    tempDir,
    instrumentModule(instrumentModule(depth2.code, 'Child', { setupCounts: true }), 'Grand', {
      setupCounts: true,
    }),
    'depth2',
  );
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}
