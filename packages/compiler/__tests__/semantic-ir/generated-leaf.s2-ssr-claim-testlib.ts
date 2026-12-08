/**
 * Shared helpers for the M08 S2 acceptance browser suites.
 *
 * Split out of `generated-leaf.s2-ssr-claim.browser.test.ts` (Alpha18 wave 3b):
 * the S2 Board fixture, the request-host/request-signal builders, the module
 * instantiator and the real-Chromium page harness live here once; the three
 * suites own the assertions. Extracted verbatim.
 */

import { expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import * as compiledRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import { signal as nodeSignal } from '../../../element/src/internal/signal/framework.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';
import { S2_BOARD } from './testlib/s2-board.ts';

export const FILE = '/proj/src/m08-s2-acceptance.tsx';

export const S2_INITIAL = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

export const S2_WIRE =
  '<section><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul>';

export const FOCUS_CARRIER = '<p id="draft" contenteditable="true">note</p>';

export const INPUT_CARRIER = '<input id="board-field" type="text" value="server">';

export const S2_SSR = `${S2_WIRE}${FOCUS_CARRIER}${INPUT_CARRIER}</section>`;

export const ENTRY_LOCAL_SIGNAL = `import { signal } from '@openelement/element';
function Rows(props) {
  const items = signal([{ id: 'a' }]);
  return <ul>{items.value.map((item) => { const draft = signal(item.id); return <li key={item.id}>{draft.value}</li>; })}</ul>;
}
`;

export const VOID_INPUT = `function InputFocus(props) {
  return <section><p id="draft" contenteditable="true">note</p><input id="field" /><span>x</span></section>;
}
`;

export const ROW_PRIVATE_DRAFT = `import { signal } from '@openelement/element';
function Row(props) { const draft = signal(props.item.id); return <li>{draft.value}</li>; }
function Rows(props) { const items = signal([{ id: 'a' }]); return <ul>{items.value.map((item) => <Row key={item.id} item={item} />)}</ul>; }
`;

export const UNSUPPORTED_KEY = `import { signal } from '@openelement/element';
function Unsupported(props) {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
function UnsupportedObject(props) {
  const items = signal([{ id: {}, label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item}>{item.label}</li>)}</ul>;
}
`;

export const RUNTIME = { ...compiledRuntime, runtimeProbe };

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

export function compile(authoredSource: string): Fixture {
  const front = compileFunctionModule(authoredSource, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, 'frontend admission').toEqual([]);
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

export function extractExportedFunction(module: string, name: string): string {
  const marker = `export function ${name}(`;
  const start = module.indexOf(marker);
  if (start < 0) throw new Error(`missing exported function ${name}`);
  let depth = 0;
  let opened = false;
  for (let index = start; index < module.length; index++) {
    const char = module[index]!;
    if (char === '{') {
      depth += 1;
      opened = true;
    } else if (char === '}') {
      depth -= 1;
      if (opened && depth === 0) return module.slice(start, index + 1);
    }
  }
  throw new Error(`unterminated exported function ${name}`);
}

export interface Probe {
  readonly projections: number;
  readonly regions: number;
  readonly owners: number;
  readonly nodes: number;
  readonly rangeCleanups: number;
  readonly subscriptions: number;
  readonly unsubscribed: number;
  readonly lineageAccepted: number;
  readonly lineageRejected: number;
  readonly disposed: number;
}

export function probe(): Probe {
  return RUNTIME.runtimeProbe.snapshot() as Probe;
}

export interface RequestSignal<T> {
  readonly value: T;
}

export function requestSignal<T>(initial: T): {
  signal: RequestSignal<T>;
  subscribes: () => number;
} {
  const inner = nodeSignal(initial);
  let subscribeCount = 0;
  const signal: RequestSignal<T> = {
    get value(): T {
      return inner.value;
    },
    set value(next: T) {
      inner.value = next;
    },
    subscribe(): () => void {
      subscribeCount += 1;
      throw new Error('SSR must not subscribe to a request binding');
    },
  } as RequestSignal<T> & { subscribe(): () => void };
  return { signal, subscribes: () => subscribeCount };
}

export interface RequestHost {
  readonly host: {
    readonly bindings: Record<string, unknown>;
    connect(): void;
    onConnect(): void;
    disconnect(): void;
  };
  readonly reads: Record<string, number>;
  readonly connectCalls: readonly string[];
}

export function requestHost(values: Record<string, unknown>): RequestHost {
  const reads: Record<string, number> = {};
  const bindings: Record<string, unknown> = {};
  const connectCalls: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(bindings, name, {
      enumerable: true,
      configurable: false,
      get() {
        const count = (reads[name] ?? 0) + 1;
        reads[name] = count;
        if (count > 1) throw new Error(`one-shot request binding "${name}" read twice`);
        return value;
      },
    });
  }
  const host = {
    bindings,
    connect: () => {
      connectCalls.push('connect');
    },
    onConnect: () => {
      connectCalls.push('onConnect');
    },
    disconnect: () => {
      connectCalls.push('disconnect');
    },
  };
  return { host, reads, connectCalls };
}

export const BOARD_FIXTURE = compile(S2_BOARD);

export const BOARD_LOADED = BOARD_FIXTURE.loaded;

export function renderS2(items: readonly unknown[] = S2_INITIAL, open = true, count = 0): string {
  const request = requestHost({
    open: requestSignal(open).signal,
    items: requestSignal(items).signal,
    count: requestSignal(count).signal,
  });
  return ssr(BOARD_LOADED, 'Board')({}, request.host);
}

export function browserHarnessModule(module: string): string {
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

export async function setupSuite(): Promise<void> {
  runtimeBundleDir = mkdtempSync(join(tmpdir(), 'oe-m08-s2-acceptance-'));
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
      `export { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, readEntryKeyMarker } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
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
  console.log(`[M08-S2] engine=chromium version=${browser.version()} LOCAL`);
}
export const SETUPSUITE_TIMEOUT = 120_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (runtimeBundleDir !== '') rmSync(runtimeBundleDir, { recursive: true, force: true });
}

export async function newPage(generated: Fixture): Promise<Page> {
  const page = await browser.newPage();
  await page.addScriptTag({ content: runtimeBundle });
  await page.addScriptTag({ content: browserHarnessModule(generated.module) });
  return page;
}

export interface BrowserProbe {
  readonly projections: number;
  readonly regions: number;
  readonly owners: number;
  readonly nodes: number;
  readonly rangeCleanups: number;
  readonly subscriptions: number;
  readonly unsubscribed: number;
  readonly lineageAccepted: number;
  readonly lineageRejected: number;
  readonly disposed: number;
}

export interface BrowserBoardResult {
  readonly claim: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly focusPreserved: boolean;
    readonly selectionPreserved: boolean;
    readonly nodeIdentity: boolean;
    readonly branchIdentity: boolean;
    readonly draftIdentity: boolean;
    readonly classification: {
      readonly structure: string;
      readonly values: string;
      readonly clean: boolean;
    };
  };
  readonly draft: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly liSame: boolean;
    readonly texts: readonly string[];
  };
  readonly reorder: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly sameObjects: boolean;
    readonly texts: readonly string[];
    readonly markers: readonly string[];
  };
  readonly replacement: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly sameObjects: boolean;
    readonly texts: readonly string[];
  };
  readonly insert: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly kept: boolean;
    readonly count: number;
    readonly texts: readonly string[];
  };
  readonly remove: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly kept: boolean;
    readonly count: number;
    readonly texts: readonly string[];
  };
  readonly toggle: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly branchReplaced: boolean;
    readonly sectionSame: boolean;
    readonly listSame: boolean;
    readonly draftSame: boolean;
  };
  readonly dispose: {
    readonly liveBefore: number;
    readonly defaultDelta: BrowserProbe;
    readonly detachedStillThere: boolean;
    readonly reclaimProbe: BrowserProbe;
    readonly reclaimMutations: readonly string[];
    readonly reclaimIdentity: boolean;
    readonly detachDelta: BrowserProbe;
    readonly childrenAfterDetach: number;
  };
}

export interface MismatchCase {
  readonly label: string;
  readonly html: string;
  readonly items: readonly unknown[];
}

export interface MismatchOutcome {
  readonly label: string;
  readonly error: string | null;
  readonly code: string | null;
  readonly mutations: readonly string[];
  readonly probe: BrowserProbe;
  readonly domSame: boolean;
}

export interface MismatchMatrixResult {
  readonly outcomes: readonly MismatchOutcome[];
  readonly retry: {
    readonly error: string | null;
    readonly probe: BrowserProbe;
    readonly mutations: readonly string[];
    readonly texts: readonly string[];
    readonly identity: boolean;
  };
}

export interface UnsupportedMountResult {
  readonly mountedHtml: string;
  readonly mountedMarkers: readonly string[];
  readonly error: string | null;
  readonly code: string | null;
  readonly probe: BrowserProbe;
  readonly domSame: boolean;
  readonly claimedMarkers: readonly string[];
}
