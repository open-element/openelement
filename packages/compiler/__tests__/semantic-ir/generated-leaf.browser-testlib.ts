/**
 * Shared helpers for the generated-leaf browser evidence suites.
 *
 * Split out of `generated-leaf.browser.test.ts` (Alpha18 wave 3b): the engine
 * matrix, the compile+bundle builders, the module harness and the runScenario
 * driver live here once; the three suites own their S1/S2/S2b scenarios.
 * Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  generateLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/leaf.tsx';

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

export function generatedModule(source: string): string {
  const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
  if (front.diagnostics.length > 0) {
    throw new Error(`frontend refused: ${front.diagnostics.map((d) => d.code).join(', ')}`);
  }
  const generated = generateLeafModule(front.module!);
  if (generated.module === null) {
    throw new Error(`codegen refused: ${generated.diagnostics.map((d) => d.code).join(', ')}`);
  }
  return generated.module;
}

export interface HarnessOptions {
  /**
   * Expose the generated children-projection handles: every
   * `const __oe_childrenProjectionN = insertRecipe(...)` statement also pushes
   * its handle onto `window.__oeChildrenProjections`, so the deletion-isolation
   * scenario can dispose ONE generated projection site. This is a harness-only
   * text transform mirroring the factory extraction; the generator does not
   * emit it.
   */
  readonly exposeChildrenProjections?: boolean;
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
  let preamble = '';
  if (options.exposeChildrenProjections === true) {
    body = body.replace(
      /const (__oe_childrenProjection\d+) = (insertRecipe\([^;]*\));/g,
      'const $1 = $2; window.__oeChildrenProjections.push($1);',
    );
    preamble = 'window.__oeChildrenProjections = [];\n';
  }
  // Each scenario injects its own module: wrap in an IIFE so consecutive
  // script tags cannot collide on their top-level runtime destructuring.
  return `(function () {\n${preamble}${body}\nwindow.__oeModule = { ${names.join(', ')} };\n})();\n`;
}

export async function buildRuntimeBundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-m05-runtime-'));
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(
      entry,
      [
        `export { createRecipe, insertRecipe } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/recipe.ts`)};`,
        `export { reconcileEachEntries } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/each-reconcile.ts`)};`,
        `export { bindSignalWrites, runUntracked } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/bindings.ts`)};`,
        `export { runtimeProbe } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/observability.ts`)};`,
        `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/values.ts`)};`,
        `export { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, readEntryKeyMarker } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/claim-invariants.ts`)};`,
        `export { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/markers.ts`)};`,
        `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/runtime/list-key.ts`)};`,
        `export { escapeText } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/escape-text.ts`)};`,
        `export { escapeAttrValue } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/core/html-escape.ts`)};`,
        `export { isMarkedStyleLinkNode } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/style-link-tags.ts`)};`,
        `export { LifetimeScope } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/compiled/lifetime-scope.ts`)};`,
        `export { signal, computed } from ${JSON.stringify(`${REPO_ROOT}packages/element/src/internal/signal/framework.ts`)};`,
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
        lib: {
          entry,
          formats: ['iife'],
          name: '__oeRuntime',
          fileName: () => 'runtime.js',
        },
      },
    });
    const output = Array.isArray(result)
      ? result[0]!.output
      : (result as { output: unknown[] }).output;
    const chunk = (output as Array<{ type: string; code?: string }>).find(
      (entry) => entry.type === 'chunk',
    );
    if (chunk?.code === undefined) throw new Error('runtime bundle produced no chunk');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Snapshot {
  readonly html: string;
  readonly text: string;
  readonly tags: string[];
  readonly attributes: Record<string, string | null>;
  readonly childCount: number;
}

export interface DriverResult {
  readonly mounted: Snapshot;
  readonly updated: Snapshot | null;
  readonly afterDefaultDispose: Snapshot | null;
  readonly afterDetachDispose: Snapshot | null;
  readonly throwingCleanup: {
    readonly threw: boolean;
    readonly message: string;
    readonly normalUnsubscribed: boolean;
  } | null;
  readonly emptyMountedChildCount: number | null;
  readonly directMount: { detachedRoots: number; writes: number } | null;
  readonly missingPropsChannel: string | null;
}

export async function runScenario(
  page: Page,
  moduleCode: string,
  scenario: string,
): Promise<DriverResult> {
  await page.addScriptTag({ content: harnessModule(moduleCode) });
  return page.evaluate(
    ({ scenario }) => {
      interface SignalLike<T> {
        readonly value: T;
        subscribe(fn: (value: T) => void): () => void;
      }
      interface Recipe {
        mount: (owner: unknown, props: object) => Node[];
      }
      interface Runtime {
        createRecipe: unknown;
        insertRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
          before?: Node | null,
        ) => { dispose(detach?: boolean): void; nodes: readonly Node[] };
        LifetimeScope: new () => { dispose(): void };
        signal: <T>(value: T) => SignalLike<T> & { value: T };
        computed: <T>(fn: () => T) => SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => Recipe>;
        }
      ).__oeModule;
      const host = document.getElementById('host') as HTMLElement;
      host.replaceChildren();
      const scope = new runtime.LifetimeScope();
      const snapshot = (): Snapshot => ({
        html: host.innerHTML,
        text: host.textContent ?? '',
        tags: [...host.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()),
        attributes: Object.fromEntries(
          [...(host.firstElementChild?.attributes ?? [])].map((attribute) => [
            attribute.name,
            attribute.value,
          ]),
        ),
        childCount: host.childNodes.length,
      });
      const result: DriverResult = {
        mounted: snapshot(),
        updated: null,
        afterDefaultDispose: null,
        afterDetachDispose: null,
        throwingCleanup: null,
        emptyMountedChildCount: null,
        directMount: null,
        missingPropsChannel: null,
      };
      const empty = snapshot();
      result.mounted = empty;

      if (scenario === 'counter') {
        const count = runtime.signal(0);
        const doubled = runtime.computed(() => count.value * 2);
        const propsChanged = runtime.signal(0);
        const hostValues = {
          props: { label: 'ready' },
          bindings: { count, doubled },
          propsChanged,
        };
        const recipe = factories.createCounterRecipe!(scope, hostValues);
        const projection = runtime.insertRecipe(scope, recipe, host);
        result.mounted = snapshot();
        count.value = 5;
        result.updated = snapshot();
        (hostValues.props as { label: string }).label = 'next';
        propsChanged.value += 1;
        result.updated = snapshot();
        projection.dispose();
        result.afterDefaultDispose = snapshot();
        return result;
      }

      if (scenario === 'detach') {
        const count = runtime.signal(1);
        const hostValues = {
          props: { label: 'x' },
          bindings: { count, doubled: runtime.computed(() => count.value) },
        };
        try {
          factories.createCounterRecipe!(scope, hostValues);
        } catch (error) {
          result.missingPropsChannel = (error as Error).message;
        }
        const recipe = factories.createCounterRecipe!(scope, {
          ...hostValues,
          propsChanged: runtime.signal(0),
        });
        const directOwner = new runtime.LifetimeScope();
        const observer = new MutationObserver(() => {});
        observer.observe(document.body, { childList: true, subtree: true });
        try {
          const roots = recipe.mount(directOwner, {});
          result.directMount = {
            detachedRoots: roots.filter((node) => node.parentNode === null).length,
            writes: observer.takeRecords().length,
          };
        } finally {
          observer.disconnect();
          directOwner.dispose();
        }
        const projection = runtime.insertRecipe(scope, recipe, host);
        result.mounted = snapshot();
        projection.dispose(true);
        result.afterDetachDispose = snapshot();
        return result;
      }

      if (scenario === 'multi') {
        const recipe = factories.createMultiRecipe!(scope, {
          props: { title: 'x' },
          bindings: { label: runtime.signal('a') },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        result.mounted = snapshot();
        projection.dispose(true);
        result.afterDetachDispose = snapshot();
        return result;
      }

      if (scenario === 'empty') {
        const recipe = factories.createEmptyRecipe!(scope, { props: {}, bindings: {} });
        const projection = runtime.insertRecipe(scope, recipe, host);
        result.emptyMountedChildCount = host.childNodes.length;
        projection.dispose(true);
        return result;
      }

      if (scenario === 'throwing') {
        let normalUnsubscribed = false;
        const normal: SignalLike<number> = {
          value: 0,
          subscribe() {
            return () => {
              normalUnsubscribed = true;
            };
          },
        };
        const throwing: SignalLike<number> = {
          value: 0,
          subscribe() {
            return () => {
              throw new Error('OEIR_TEST_THROWING_CLEANUP');
            };
          },
        };
        const recipe = factories.createThrowingRecipe!(scope, {
          props: { label: 'x' },
          bindings: { normal, throwing },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        try {
          projection.dispose(true);
        } catch (error) {
          result.throwingCleanup = {
            threw: true,
            message: String((error as Error).message),
            normalUnsubscribed,
          };
        }
        result.afterDetachDispose = snapshot();
        return result;
      }

      return result;
    },
    { scenario },
  );
}

export const COUNTER_SOURCE = `import { signal, computed } from '@openelement/element';
function Counter(props) {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  return (
    <section data-count={count.value} data-doubled={doubled.value}>
      <p title={props.label}>{props.label}: {count.value} / {doubled.value}</p>
    </section>
  );
}
`;

export const MULTI_SOURCE = `import { signal } from '@openelement/element';
function Multi(props) {
  const label = signal('a');
  return <><h1>{label.value}</h1><p title={props.title}>text</p></>;
}
`;

export const EMPTY_SOURCE = 'function Empty(props) { return <></>; }\n';

export const THROWING_SOURCE = `import { signal } from '@openelement/element';
function Throwing(props) {
  const normal = signal(0);
  const throwing = signal(0);
  return <div title={props.label}>{normal.value}:{throwing.value}</div>;
}
`;
