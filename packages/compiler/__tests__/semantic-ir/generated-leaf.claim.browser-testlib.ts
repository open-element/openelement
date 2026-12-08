/**
 * Shared helpers for the generated-leaf claim browser suites (engine matrix,
 * authored sources and bundle builders).
 *
 * Split out of `generated-leaf.claim.browser.test.ts` (Alpha18 wave 3b).
 * Extracted verbatim; no assertion lives in this module.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  generateLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/claim.tsx';

export const SERVER_HTML_CLAIM_PATH = '服务端 HTML 字符串 → 生成叶 claim';

export interface Engine {
  readonly name: string;
  readonly launch: () => Promise<Browser>;
}

export function engines(): Engine[] {
  const all: Engine[] = [
    { name: 'chromium', launch: () => chromium.launch() },
    { name: 'firefox', launch: () => firefox.launch() },
    { name: 'webkit', launch: () => webkit.launch() },
  ];
  switch (process.env.OE_BROWSER_MATRIX ?? 'chromium') {
    case '':
    case 'chromium':
      return [all[0]!];
    case 'firefox':
      return [all[1]!];
    case 'webkit':
      return [all[2]!];
    case 'full':
      return all;
    default:
      throw new Error(`unknown OE_BROWSER_MATRIX: ${process.env.OE_BROWSER_MATRIX}`);
  }
}

export const SOURCE = `import { signal } from '@openelement/element';
function Twice(props) {
  const item = <span><b>x</b><i>y</i></span>;
  return <div>{item}{item}</div>;
}
function Flat(props) {
  const item = <span>x<i>y</i></span>;
  return <div>{item}{item}</div>;
}
function Frame(props) {
  return <div><section>{props.children}</section><aside>{props.children}</aside></div>;
}
function Repeat(props) {
  const label = signal('a');
  return <Frame><b>{label.value}</b><i>y</i></Frame>;
}
function Adversarial(props) {
  return <div><p>a</p><section><><div><b>x</b><i>y</i></div></></section></div>;
}
function Wrapped(props) {
  return <div><Adversarial /></div>;
}
function Child(props) {
  return <em>{props.text}</em>;
}
function Mixed(props) {
  const chip = <i>c</i>;
  return <div><b>b</b>{chip}<Child text="k" /><u>u</u></div>;
}
function Bound(props) {
  const label = signal('a');
  const flag = signal(false);
  return <p data-n={label.value} hidden={flag.value}>{label.value}</p>;
}
function Echo(props) {
  const label = signal('a');
  const item = <b>{label.value}</b>;
  return <div>{item}{item}</div>;
}
function Field(props) {
  return <input id="field" value="hello" />;
}
function Deep(props) {
  return <div><article><p>one</p><p>two</p></article><aside><i>a</i><i>b</i></aside></div>;
}
`;

export const SYNC_LEAF_SOURCE =
  'export function Leaf(props: { name: string }) { return <p id="leaf">{props.name}</p>; }\n';

export function generatedModule(source: string): string {
  const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
  if (front.diagnostics.length > 0) {
    throw new Error(`frontend refused: ${front.diagnostics.map((item) => item.code).join(', ')}`);
  }
  const generated = generateLeafModule(front.module!);
  if (generated.module === null) {
    throw new Error(
      `codegen refused: ${generated.diagnostics.map((item) => item.code).join(', ')}`,
    );
  }
  return generated.module;
}

export function functionBody(module: string, name: string): string {
  const start = module.indexOf(`function ${name}`);
  if (start < 0) throw new Error(`missing ${name}`);
  const next = module.indexOf('\nfunction ', start + 1);
  return module.slice(start, next === -1 ? module.length : next);
}

export interface HarnessOptions {
  readonly exposeRangeClaims?: boolean;
}

export function harnessModule(module: string, options: HarnessOptions = {}): string {
  const importLine = new RegExp(
    `^import \\{[^}]+\\} from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)};$`,
    'm',
  );
  const names = [...module.matchAll(/^export function (create\w+Recipe)\(/gm)].map(
    (match) => match[1]!,
  );
  const withoutImport = module.replace(importLine, (line) => {
    const imported = line.slice(line.indexOf('{') + 1, line.indexOf('}')).trim();
    return `const { ${imported} } = window.__oeRuntime;`;
  });
  let body = withoutImport.replace(/^export function /gm, 'function ');
  const preamble = 'window.__oeRangeClaims = [];\n';
  if (options.exposeRangeClaims === true) {
    body = body.replace(
      /const (__oe_range\d+) = (claimStaticSiblingRange\([^;]*\));/g,
      'const $1 = $2; window.__oeRangeClaims.push($1);',
    );
  }
  return `(function () {\n${preamble}${body}\nwindow.__oeModule = { ${names.join(', ')} };\n})();\n`;
}

export async function buildRuntimeBundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-m07-2-runtime-'));
  try {
    const entry = join(dir, 'entry.ts');
    const element = join(REPO_ROOT, 'packages/element/src/internal');
    const runtime = join(element, 'compiled/runtime');
    writeFileSync(
      entry,
      [
        `import { claimRecipe as claimRecipeImpl, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
        `import { bindSignalWrites as bindSignalWritesImpl } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
        `import { parentScopeOf } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
        `import { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
        `export { createRecipe, insertRecipe };`,
        `export { runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
        `export { runtimeProbe };`,
        `const subscriptionsByScope = new Map<object, number>();`,
        `export function bindSignalWrites(scope: object, signal: unknown, name: string, fn: (value: unknown) => void) {`,
        `  const unsub = bindSignalWritesImpl(scope as never, signal as never, name, fn);`,
        `  subscriptionsByScope.set(scope, (subscriptionsByScope.get(scope) ?? 0) + 1);`,
        `  return unsub;`,
        `}`,
        `function subscriptionsUnder(owner: object): number {`,
        `  let count = 0;`,
        `  for (const [scope, opened] of subscriptionsByScope) {`,
        `    let current: object | undefined = scope;`,
        `    while (current !== undefined) {`,
        `      if (current === owner) { count += opened; break; }`,
        `      current = parentScopeOf(current as never);`,
        `    }`,
        `  }`,
        `  return count;`,
        `}`,
        `export const claimLog: Array<{ parent: unknown; projection: { region: number; owner: object; nodes: readonly Node[]; dispose(detach?: boolean): void }; subscriptions: number }> = [];`,
        `function refreshClaimLog() {`,
        `  for (const record of claimLog) record.subscriptions = subscriptionsUnder(record.projection.owner);`,
        `}`,
        `export function claimRecipe(owner: unknown, recipe: unknown, parent: Node) {`,
        `  const projection = claimRecipeImpl(owner as never, recipe as never, parent);`,
        `  claimLog.push({ parent, projection, subscriptions: 0 });`,
        `  refreshClaimLog();`,
        `  return projection;`,
        `}`,
        `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
        `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
        `export { assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, isWhenEndMarker, leafClaimMismatch } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
        `export { emitComment, MARKERS, markerText, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
        `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
        `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
        `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
        `export { LifetimeScope } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
        `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
        '',
      ].join('\n'),
    );
    const result = await build({
      configFile: false,
      root: dir,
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
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function buildNodeSsr(module: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-m08-2-ssr-'));
  try {
    const element = join(REPO_ROOT, 'packages/element/src/internal');
    const runtime = join(element, 'compiled/runtime');
    const shim = join(dir, 'runtime-shim.ts');
    const leaf = join(dir, 'leaf.js');
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      shim,
      [
        `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
        `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
        `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
        `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
        `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
        `export { assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, isWhenEndMarker, leafClaimMismatch } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
        `export { emitComment, MARKERS, markerText, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
        `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
        `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
        `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
        `export { LifetimeScope } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
        `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
        '',
      ].join('\n'),
    );
    writeFileSync(leaf, module);
    // Only the SSR producer is re-exported: the Node half cannot mount or
    // claim, so a fallback to the mount tree is not even reachable here.
    writeFileSync(entry, `export { Deep__ssr } from './leaf.js';\n`);
    const result = await build({
      configFile: false,
      root: dir,
      logLevel: 'silent',
      resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: shim } },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['es'], fileName: () => 'ssr.mjs' },
      },
    });
    const output = Array.isArray(result)
      ? result[0]!.output
      : (result as { output: unknown[] }).output;
    const chunk = (output as Array<{ type: string; code?: string }>).find(
      (item) => item.type === 'chunk',
    );
    if (chunk?.code === undefined) throw new Error('SSR bundle produced no chunk');
    const out = join(dir, 'ssr.mjs');
    writeFileSync(out, chunk.code);
    const loaded = (await import(pathToFileURL(out).href)) as { Deep__ssr: () => string };
    return loaded.Deep__ssr();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface MutationNote {
  readonly type: string;
  readonly target: string;
  readonly attribute: string | null;
}

export interface SiteNote {
  readonly region: number;
  readonly subscriptions: number;
  readonly distinctFromRoot: boolean;
  readonly distinctFromOthers: boolean;
}

export interface RangeNote {
  readonly ordinal: number;
  readonly distinctOwner: boolean;
}
