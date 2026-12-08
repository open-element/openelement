/**
 * Shared helpers for the M08 text-boundary browser suites.
 *
 * Split out of `generated-leaf.text-boundary.browser.test.ts` (Alpha18
 * wave 3b): the authored fixture, the module/SSR instantiator, the runtime
 * bundle and the claim probes live here once. Extracted verbatim.
 */

import { expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import * as compiledRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/text-boundary-browser.tsx';

export const SOURCE = `import { signal } from '@openelement/element';
function Adjacent(props) {
  return <p>{props.a}: {props.b}</p>;
}
function StaticRuns(props) {
  return <p><>A</>B</p>;
}
function ConstantEmpty(props) {
  const label = '';
  return <p>{label}</p>;
}
function Empty(props) {
  const value = signal('');
  return <p>{value.value}</p>;
}
function RootText(props) {
  const value = signal('');
  return <>{value.value}</>;
}
function Child(props) {
  return <>{props.text}</>;
}
function Parent(props) {
  const value = signal('');
  return <div><Child text={value.value} /><i>after</i></div>;
}
function ChildSlot(props) {
  return <b>{props.text}</b>;
}
function ParentSlot(props) {
  const label = signal('');
  return <div><ChildSlot text={label.value} /><span>expected</span></div>;
}
function TableCell(props) {
  return <table><tbody><tr><td><p>{props.value}</p></td></tr></tbody></table>;
}
`;

export const RUNTIME = { ...compiledRuntime };

export const SSR_EXPORT = /^export function ([\w$]+)\(/gm;

export const RUNTIME_IMPORT = /^import \{([^}]+)\} from [^;]+;$/m;

export function instantiate(module: string): Record<string, unknown> {
  const exported = [...module.matchAll(SSR_EXPORT)].map((match) => match[1]!);
  const importMatch = module.match(RUNTIME_IMPORT);
  if (importMatch === null) throw new Error('generated module has no runtime import');
  const imported = importMatch[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const body = module
    .replace(RUNTIME_IMPORT, `const { ${imported.join(', ')} } = __oe_runtime;`)
    .replace(/^export function /gm, 'function ');
  const factory = new Function(
    '__oe_runtime',
    `"use strict";\n${body}\nreturn { ${exported.join(', ')} };`,
  ) as (runtime: Record<string, unknown>) => Record<string, unknown>;
  return factory(RUNTIME);
}

export interface Fixture {
  readonly module: string;
  readonly loaded: Record<string, unknown>;
}

export function fixture(): Fixture {
  const front = compileFunctionModule(SOURCE, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics).toEqual([]);
  const generated = generateLeafModule(front.module!);
  expect(generated.diagnostics.map((item) => item.message)).toEqual([]);
  expect(generated.module).not.toBeNull();
  return { module: generated.module!, loaded: instantiate(generated.module!) };
}

export type SsrFunction = (
  props?: Record<string, unknown>,
  host?: { readonly bindings: Record<string, unknown> },
) => string;

export function ssr(loaded: Record<string, unknown>, name: string): SsrFunction {
  const value = loaded[`${name}__ssr`];
  if (typeof value !== 'function') throw new Error(`missing ${name}__ssr`);
  return value as SsrFunction;
}

export function harnessModule(module: string): string {
  const importMatch = module.match(RUNTIME_IMPORT);
  if (importMatch === null) throw new Error('generated module has no runtime import');
  const imported = importMatch[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const names = [...module.matchAll(/^export function (create\w+Recipe)\(/gm)].map(
    (match) => match[1]!,
  );
  const body = module
    .replace(RUNTIME_IMPORT, `const { ${imported.join(', ')} } = window.__oeRuntime;`)
    .replace(/^export function /gm, 'function ');
  return `(function () {\n${body}\nwindow.__oeModule = { ${names.join(', ')} };\n})();\n`;
}

export let runtimeBundle = '';

export let runtimeBundleDir = '';

export let browser: Browser;

export let page: Page;

export async function setupSuite(): Promise<void> {
  runtimeBundleDir = mkdtempSync(join(tmpdir(), 'oe-text-boundary-browser-'));
  const entry = join(runtimeBundleDir, 'entry.ts');
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  writeFileSync(
    entry,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `export { assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, isWhenEndMarker, leafClaimMismatch } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export { emitComment, MARKERS, markerText, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      `export { LifetimeScope } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
      `export { computed, signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: runtimeBundleDir,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: '__oeRuntime', fileName: () => 'runtime.js' },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (output as Array<{ type: string; code?: string }>).find(
    (item) => item.type === 'chunk',
  );
  if (chunk?.code === undefined) throw new Error('runtime bundle produced no chunk');
  runtimeBundle = chunk.code;
  browser = await chromium.launch();
  console.log(`[M08-text-boundary] engine=chromium version=${browser.version()} LOCAL`);
}
export const SETUPSUITE_TIMEOUT = 120_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (runtimeBundleDir !== '') rmSync(runtimeBundleDir, { recursive: true, force: true });
}

export interface Prepared {
  readonly generated: Fixture;
}

export async function prepare(): Promise<Prepared> {
  const generated = fixture();
  page = await browser.newPage();
  await page.addScriptTag({ content: runtimeBundle });
  await page.addScriptTag({ content: harnessModule(generated.module) });
  return { generated };
}

export interface PairSnapshot {
  readonly claimError: string | null;
  readonly claimMutations: number;
  readonly nodes: readonly string[];
  readonly sameRoot: boolean;
  readonly sameStart: boolean;
  readonly sameEnd: boolean;
  readonly textA: string;
  readonly textB: string;
  readonly staticText: string;
  readonly updateMutations: readonly string[];
  readonly textBNodeSame: boolean;
  readonly startSameAfterUpdate: boolean;
  readonly endSameAfterUpdate: boolean;
  readonly afterDefaultDispose: number;
  readonly afterDetachDispose: number;
}
