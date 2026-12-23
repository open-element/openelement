/** Shared SSR and Chromium harness for generated leaf recipes. Each test opens an isolated page. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import * as compiledRuntime from '../../../../element/src/internal/compiled/leaf-runtime.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './element-classifier.ts';

const SSR_EXPORT = /^export function ([\w$]+)\(/gm;
const RUNTIME_IMPORT = /^import \{([^}]+)\} from [^;]+;$/m;

function bindRuntime(module: string, runtime: string): string {
  if (!RUNTIME_IMPORT.test(module)) throw new Error('generated module has no runtime import');
  return module
    .replace(RUNTIME_IMPORT, `const {$1} = ${runtime};`)
    .replace(/^export function /gm, 'function ');
}

function instantiate(module: string): Record<string, unknown> {
  const exported = [...module.matchAll(SSR_EXPORT)].map((match) => match[1]!);
  const body = bindRuntime(module, '__oe_runtime');
  const factory = new Function(
    '__oe_runtime',
    `"use strict";\n${body}\nreturn { ${exported.join(', ')} };`,
  ) as (runtime: Record<string, unknown>) => Record<string, unknown>;
  return factory(compiledRuntime);
}

export interface CompiledFixture {
  readonly module: string;
  readonly loaded: Record<string, unknown>;
  readonly sourceMap: unknown | null;
}

export function compileFixture(
  authoredSource: string,
  file: string,
  mapAuthoredSource?: string,
): CompiledFixture {
  const front = compileFunctionModule(authoredSource, file, { importClassifier: CLASSIFIER });
  if (front.diagnostics.length > 0) {
    throw new Error(
      `frontend diagnostics: ${front.diagnostics.map((item) => `${item.code}: ${item.message}`).join('; ')}`,
    );
  }
  if (front.module === null) throw new Error('frontend produced no module');
  const generated = generateLeafModule(
    front.module,
    mapAuthoredSource === undefined ? {} : { authoredSource: mapAuthoredSource },
  );
  if (generated.diagnostics.length > 0 || generated.module === null) {
    throw new Error(
      `generator diagnostics: ${generated.diagnostics.map((item) => `${item.code}: ${item.message}`).join('; ')}`,
    );
  }
  return {
    module: generated.module,
    loaded: instantiate(generated.module),
    sourceMap: generated.sourceMap,
  };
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

function browserHarnessModule(module: string): string {
  const names = [...module.matchAll(/^export function (create\w+Recipe)\(/gm)].map(
    (match) => match[1]!,
  );
  const body = bindRuntime(module, 'window.__oeRuntime');
  return `(function () {\n${body}\nwindow.__oeModule = { ${names.join(', ')} };\n})();\n`;
}

const PAGE_HELPERS = `(function () {
  window.__oeSignal = function (runtime, name, initial, log, throwOnRead) {
    const inner = runtime.signal(initial);
    const stats = { name: name, reads: 0, opened: 0, closed: 0 };
    const signal = {
      get value() {
        stats.reads += 1;
        if (throwOnRead > 0 && stats.reads === throwOnRead) {
          throw new Error('tracked activation throw: ' + name);
        }
        return inner.value;
      },
      set value(next) { inner.value = next; },
      subscribe(fn) {
        stats.opened += 1;
        log.push(name);
        const unsub = inner.subscribe(fn);
        let closed = false;
        return function () {
          if (!closed) { closed = true; stats.closed += 1; }
          unsub();
        };
      },
    };
    return { signal: signal, stats: stats };
  };
  window.__oeSameNodes = function (before, after) {
    return before.length === after.length && before.every(function (node, index) {
      return node === after[index];
    });
  };
  window.__oeInstrumentChildOwners = function (runtime) {
    const original = runtime.LifetimeScope.prototype.child;
    const state = { count: 0 };
    runtime.LifetimeScope.prototype.child = function () {
      state.count += 1;
      return original.call(this);
    };
    return state;
  };
})();`;

async function buildRuntimeBundle(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-leaf-runtime-'));
  try {
    const entry = join(dir, 'entry.ts');
    const compiled = join(REPO_ROOT, 'packages/element/src/internal/compiled');
    writeFileSync(
      entry,
      [
        `export * from ${JSON.stringify(join(compiled, 'leaf-runtime.ts'))};`,
        `export { LifetimeScope } from ${JSON.stringify(join(compiled, 'lifetime-scope.ts'))};`,
        `export { runtimeProbe } from ${JSON.stringify(join(compiled, 'runtime/observability.ts'))};`,
        `export { parseEachMarker, parseRangeMarker, parseTextSlotMarker, parseWhenMarker } from ${JSON.stringify(join(compiled, 'runtime/markers.ts'))};`,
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
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!bundle || !('output' in bundle)) throw new Error('runtime build produced no output');
    const chunk = bundle.output.find((item) => item.type === 'chunk');
    if (!chunk) throw new Error('runtime bundle produced no chunk');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const SETUPSUITE_TIMEOUT = 120_000;

export function createClaimSuite(label: string) {
  let browser: Browser;
  let runtime: string;
  return {
    async setupSuite(): Promise<void> {
      runtime = (await buildRuntimeBundle()) + '\n' + PAGE_HELPERS;
      browser = await chromium.launch();
      console.log(`[${label}] engine=chromium version=${browser.version()} LOCAL`);
    },
    async teardownSuite(): Promise<void> {
      await browser?.close();
    },
    async newPage(fixture?: CompiledFixture): Promise<Page> {
      const page = await browser.newPage();
      if (!fixture) return page;
      try {
        await page.addScriptTag({ content: runtime });
        await page.addScriptTag({ content: browserHarnessModule(fixture.module) });
        return page;
      } catch (error) {
        await page.close();
        throw error;
      }
    },
  };
}

export interface RuntimePage {
  claimRecipe(
    owner: unknown,
    recipe: unknown,
    parent: Node,
  ): {
    readonly nodes: readonly Node[];
    dispose(detach?: boolean): void;
  };
  insertRecipe(
    owner: unknown,
    recipe: unknown,
    parent: Node,
  ): { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  LifetimeScope: new () => { dispose(detach?: boolean): void };
  signal<T>(value: T): { value: T };
  computed<T>(fn: () => T): { readonly value: T };
  runtimeProbe: {
    reset(): void;
    snapshot(): {
      subscriptions: number;
      unsubscribed: number;
      owners: number;
      projections: number;
      rangeCleanups: number;
    };
  };
}

export interface PageModule {
  [name: string]: (owner: unknown, host: unknown) => unknown;
}

// This function runs in the fixture page. The handle keeps real DOM nodes,
// scopes and observers on the browser side of the Playwright boundary.
export function claimPage() {
  const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
    __oeRuntime: RuntimePage;
    __oeModule: PageModule;
  };
  function parse(html: string) {
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    host.innerHTML = html;
    return host;
  }
  function observe(host: Element) {
    const mutations: string[] = [];
    const record = (records: MutationRecord[]) => {
      for (const change of records) mutations.push(change.type);
    };
    const observer = new MutationObserver(record);
    observer.observe(host, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    return {
      take() {
        record(observer.takeRecords());
        return mutations.splice(0);
      },
      disconnect() {
        observer.disconnect();
      },
    };
  }
  return { runtime, factories, parse, observe };
}
