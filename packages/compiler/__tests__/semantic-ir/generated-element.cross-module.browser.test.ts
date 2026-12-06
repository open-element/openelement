/**
 * B2/B5 — cross-module function-component composition in a real engine, across
 * the repository's OE_BROWSER_MATRIX (ADR-0185 D-2/D-4/D-6).
 *
 * Engine matrix: the same contract as `vitest.config.ts`'s `matrixInstances()` —
 * default chromium (the PR layer); `OE_BROWSER_MATRIX=firefox|webkit` pins one
 * engine for attribution; `full` runs chromium+firefox+webkit (the release
 * matrix); an unknown value fails closed instead of silently running fewer
 * engines.
 *
 * The two emitted modules are built by the REAL Vite graph: the parent island's
 * `import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";`
 * resolves to the child recipe module, and both import the closed leaf-runtime
 * entry. No hand-written adapter, no second registry.
 *
 * Rows (each runs in every engine of the matrix):
 *
 * - Node produces the parent island's `<Root>__ssr` bytes; the browser parser
 *   owns the node shape; the parent's generated claim calls the imported child
 *   claim with its live cursor and adopts the server nodes with ZERO
 *   claim-period DOM mutations. Claim and mount produce the same DOM (the mount
 *   comparison is a real mount of the same emitted module, not a lookalike
 *   string). The parent's range cleanup owns the composed region.
 * - (a) claim-then-update: after the claim, a write to the parent's root signal
 *   refreshes the imported child's slot in place — one characterData write, the
 *   adopted text node kept.
 * - (b) disconnect/reconnect: the root node is removed and re-inserted; the
 *   retained root keeps its identity, its state and its live subscription.
 * - (c) claim-failure rollback: a mismatched child claim fails closed with
 *   `OEIR_LEAF_CLAIM_MISMATCH`, writes nothing to the borrowed DOM, leaks no
 *   subscription, and a subsequent correct claim still succeeds (the shared
 *   module-level claim cursor is restored).
 * - (d) two instances of the same parent compose isolated child state.
 * - (e) a light-root parent and a shadow-root parent compose ONE shared child
 *   module instance (one module evaluation in the graph, isolated state).
 * - the imported child's per-read props refresh works through `host.propDeps`
 *   when it is mounted directly.
 *
 * The suite owns the LEAF composition contract; the appended CE tail
 * (descriptor, shell import, class registration) is covered by the
 * generated-element browser suites and is not part of the cross-module ABI
 * under test. Node SSR wire comes from the emitted producer, never a hand-built
 * HTML string.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';
const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;
const LIGHT_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true });
`;

const CHILD_SOURCE = `export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

/**
 * The stateful parent used by the claim/update, disconnect/reconnect,
 * claim-failure and two-instance rows: one static reference (dedupe stays
 * exercised) plus one signal-driven reference whose slot must refresh through
 * `host.propDeps` after both mount and claim.
 */
const PARENT_SOURCE = `${SIDECAR}import { Child } from './child.tsx';
import { signal } from '@openelement/element';
export default function Root() {
  const label = signal('a');
  return <div class="root"><Child label="hello" /><Child label={label.value} /></div>;
}
`;

/** The two roots of row (e): the root kind is a fact of the emitted descriptor. */
const LIGHT_PARENT_SOURCE = `${LIGHT_SIDECAR}import { Child } from './child.tsx';
import { signal } from '@openelement/element';
export default function LightRoot() {
  const label = signal('light-a');
  return <div class="root-light"><Child label={label.value} /></div>;
}
`;

const SHADOW_PARENT_SOURCE = `${SIDECAR}import { Child } from './child.tsx';
import { signal } from '@openelement/element';
export default function ShadowRoot() {
  const label = signal('shadow-a');
  return <div class="root-shadow"><Child label={label.value} /></div>;
}
`;

const LIST_PARENT_SOURCE = `${SIDECAR}import { Child } from './child.tsx';
import { signal } from '@openelement/element';
export default function ListRoot() {
  const rows = signal([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]);
  return <section>{rows.value.map((row) => <Child key={row.id} {...row} />)}</section>;
}
`;

const LEAF_RUNTIME_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/leaf-runtime.ts',
);
const LIFETIME_SCOPE_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/lifetime-scope.ts',
);
const SIGNAL_ENTRY = join(REPO_ROOT, 'packages/element/src/internal/signal/framework.ts');

interface Engine {
  readonly name: string;
  readonly launch: () => Promise<Browser>;
}

/** Same OE_BROWSER_MATRIX contract as vitest.config.ts / the browser suites. */
function engines(): Engine[] {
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

/** The browser-side API the fixture bundle publishes (real emitted modules). */
interface BrowserApi {
  readonly createRecipe: (...args: unknown[]) => unknown;
  readonly insertRecipe: (
    scope: unknown,
    recipe: unknown,
    parent: Node,
  ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  readonly claimRecipe: (
    scope: unknown,
    recipe: unknown,
    parent: Node,
  ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  readonly LifetimeScope: new () => { child(): unknown; dispose(detach?: boolean): void };
  readonly signal: <T>(value: T) => { value: T };
  readonly childEntry: { mount: (...args: unknown[]) => readonly Node[] };
  readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly createLightRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly createShadowRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly createListRootRecipe: (owner: unknown, host: unknown) => unknown;
}

interface Fixture {
  readonly rootWire: string;
  readonly lightWire: string;
  readonly shadowWire: string;
  readonly listWire: string;
  readonly browserBundle: string;
  readonly lightCode: string;
  readonly shadowCode: string;
}

const fixtureRoots: string[] = [];
let fixture: Fixture;

interface BuildOutput {
  readonly output: Array<{ type: string; code?: string }>;
}

function firstChunk(built: unknown): string {
  const output = (
    Array.isArray(built) ? built[0]!.output : (built as BuildOutput).output
  ) as Array<{
    type: string;
    code?: string;
  }>;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the fixture build produced no chunk');
  return chunk.code;
}

/** The leaf composition half of one emitted generated-element module. */
function parentLeaf(code: string): string {
  return code.split('\n// ---- generated native element (M09-1) ----')[0]!;
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

async function buildFixture(): Promise<Fixture> {
  const child = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
    recipeModule: { components: ['Child'] },
  });
  if (child === null) throw new Error('the recipe lane refused the child fixture');
  const componentModules = (specifier: string) =>
    specifier === './child.tsx' ? { moduleId: CHILD_MODULE_ID, components: ['Child'] } : null;
  const compileParent = (source: string, file: string, tag: string) => {
    const compiled = compileGeneratedElementCrossModuleIfAdmitted(source, file, {
      site: { tag },
      componentModules,
    });
    if (compiled === null) throw new Error(`the island lane refused the parent fixture ${file}`);
    return compiled;
  };
  const root = compileParent(PARENT_SOURCE, '/proj/app/islands/root.tsx', 'x-root');
  const light = compileParent(LIGHT_PARENT_SOURCE, '/proj/app/islands/light.tsx', 'x-root-light');
  const shadow = compileParent(
    SHADOW_PARENT_SOURCE,
    '/proj/app/islands/shadow.tsx',
    'x-root-shadow',
  );
  const list = compileParent(LIST_PARENT_SOURCE, '/proj/app/islands/list.tsx', 'x-root-list');

  const dir = mkdtempSync(join(tmpdir(), 'oe-b5-cross-module-'));
  fixtureRoots.push(dir);
  // The emitted modules are written under the authored file names, so the
  // parent's authored specifier is resolved by the real Vite graph.
  writeFileSync(join(dir, 'child.tsx'), child.code);
  writeFileSync(join(dir, 'root.js'), parentLeaf(root.code));
  writeFileSync(join(dir, 'light.js'), parentLeaf(light.code));
  writeFileSync(join(dir, 'shadow.js'), parentLeaf(shadow.code));
  writeFileSync(join(dir, 'list.js'), parentLeaf(list.code));
  const imports = [
    `import { createRecipe, insertRecipe, claimRecipe } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
    `import { LifetimeScope } from ${JSON.stringify(LIFETIME_SCOPE_ENTRY)};`,
    `import { signal } from ${JSON.stringify(SIGNAL_ENTRY)};`,
    `import { createRootRecipe, Root__ssr } from './root.js';`,
    `import { createLightRootRecipe, LightRoot__ssr } from './light.js';`,
    `import { createShadowRootRecipe, ShadowRoot__ssr } from './shadow.js';`,
    `import { createListRootRecipe, ListRoot__ssr } from './list.js';`,
    `import { __oe_component_Child } from './child.tsx';`,
  ].join('\n');
  writeFileSync(
    join(dir, 'browser.ts'),
    `${imports}\n(globalThis as unknown as { __oeCrossModule: unknown }).__oeCrossModule = { createRecipe, insertRecipe, claimRecipe, ` +
      `LifetimeScope, signal, createRootRecipe, createLightRootRecipe, createShadowRootRecipe, createListRootRecipe, ` +
      `childEntry: __oe_component_Child };\n`,
  );
  writeFileSync(
    join(dir, 'node.ts'),
    `${imports}\nexport { Root__ssr, LightRoot__ssr, ShadowRoot__ssr, ListRoot__ssr };\n`,
  );
  const alias = { [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY };
  const browserBuilt = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(dir, 'browser.ts'),
        formats: ['iife'],
        name: '__oeCrossModuleBundle',
        fileName: () => 'browser.js',
      },
    },
  });
  const browserBundle = firstChunk(browserBuilt);
  const nodeBuilt = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias },
    build: {
      write: false,
      minify: false,
      lib: { entry: join(dir, 'node.ts'), formats: ['es'], fileName: () => 'node.js' },
    },
  });
  const nodeModulePath = join(dir, 'node.mjs');
  writeFileSync(nodeModulePath, firstChunk(nodeBuilt));
  const nodeModule = (await import(/* @vite-ignore */ pathToFileURL(nodeModulePath).href)) as {
    Root__ssr: (props: Record<string, unknown>, host: unknown) => string;
    LightRoot__ssr: (props: Record<string, unknown>, host: unknown) => string;
    ShadowRoot__ssr: (props: Record<string, unknown>, host: unknown) => string;
    ListRoot__ssr: (props: Record<string, unknown>, host: unknown) => string;
  };
  // Zero-parameter component bodies keep the parameterless producer form; the
  // host record is the leaf's `{bindings}` shape (the SERVER producer creates
  // the root instance state itself, ADR-0183 D-4).
  const host = { bindings: {} };
  return {
    rootWire: nodeModule.Root__ssr({}, host),
    lightWire: nodeModule.LightRoot__ssr({}, host),
    shadowWire: nodeModule.ShadowRoot__ssr({}, host),
    listWire: nodeModule.ListRoot__ssr({}, host),
    browserBundle,
    lightCode: light.code,
    shadowCode: shadow.code,
  };
}

beforeAll(async () => {
  fixture = await buildFixture();
}, 180_000);

afterAll(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const MATRIX = engines();

/** The page-side helper record `PAGE_HELPERS` publishes (see below). */
interface PageTestHelpers {
  flush(): Promise<void>;
  observe(target: Node): { take(): string[]; disconnect(): void };
}

/** MutationObservation + flush, published once per page from the emitted bundle. */
const PAGE_HELPERS = `
globalThis.__oeTest = {
  flush: async function () { for (let index = 0; index < 4; index += 1) await Promise.resolve(); },
  observe: function (target) {
    const delivered = [];
    const observer = new MutationObserver(function (records) {
      for (const record of records) delivered.push(record.type);
    });
    observer.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    observer.takeRecords();
    return {
      take: function () {
        const records = delivered.splice(0);
        for (const record of observer.takeRecords()) records.push(record.type);
        return records;
      },
      disconnect: function () { observer.disconnect(); },
    };
  },
};
`;

for (const engine of MATRIX) {
  describe(`cross-module composition in real ${engine.name}`, () => {
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
      browser = await engine.launch();
      console.log(`[B5-cross-module] engine=${engine.name} version=${browser.version()} LOCAL`);
      page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: fixture.browserBundle });
      await page.addScriptTag({ content: PAGE_HELPERS });
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('a list spread refreshes an imported child on its adopted keyed nodes', async () => {
      const result = await page.evaluate(async (serverHtml) => {
        const api = (globalThis as unknown as { __oeCrossModule: BrowserApi }).__oeCrossModule;
        const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
        const host = document.createElement('div');
        host.innerHTML = serverHtml;
        document.body.replaceChildren(host);
        const rows = api.signal([
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ]);
        const paragraphs = () => [...host.querySelectorAll('p.child')];
        const before = paragraphs();
        const observation = test.observe(host);
        const scope = new api.LifetimeScope();
        const recipe = api.createListRootRecipe(scope, { props: {}, bindings: { rows } });
        const projection = api.claimRecipe(scope, recipe, host);
        await test.flush();
        const adopted = paragraphs();
        const claimedSame = before.length === 2 && before.every((node, i) => adopted[i] === node);
        const claimMutations = observation.take();
        rows.value = [
          { id: 'b', label: 'B2' },
          { id: 'a', label: 'A2' },
        ];
        await test.flush();
        const updated = paragraphs();
        const reorderedSame = updated[0] === before[1] && updated[1] === before[0];
        const updatedText = updated.map((node) => node.textContent);
        projection.dispose(true);
        observation.disconnect();
        return {
          claimedSame,
          claimMutations,
          reorderedSame,
          updatedText,
          remaining: host.childNodes.length,
        };
      }, fixture.listWire);
      expect(result).toEqual({
        claimedSame: true,
        claimMutations: [],
        reorderedSame: true,
        updatedText: ['B2', 'A2'],
        remaining: 0,
      });
    });

    test('SSR bytes parse into the claimed region with zero claim-period mutations', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly insertRecipe: BrowserApi['insertRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly createRootRecipe: BrowserApi['createRootRecipe'];
            readonly signal: BrowserApi['signal'];
          }
          const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div><div id="mount"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const root = host.firstChild as Element;
          const observer = test.observe(host);

          const mountScope = new api.LifetimeScope();
          const mountRecipe = api.createRootRecipe(mountScope, {
            props: {},
            bindings: { label: api.signal('a') },
          });
          const mountContainer = document.getElementById('mount') as HTMLElement;
          api.insertRecipe(mountScope, mountRecipe, mountContainer);
          const mountHtml = mountContainer.innerHTML;
          mountScope.dispose(true);

          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, {
            props: {},
            bindings: { label: api.signal('a') },
          });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const paragraphs = [...host.querySelectorAll('p.child')];
          const texts = paragraphs.map((paragraph) => paragraph.textContent);
          const beforeDispose = {
            identity: host.firstChild === root,
            sameNodes:
              paragraphs.length === 2 &&
              host.contains(paragraphs[0]!) &&
              host.contains(paragraphs[1]!),
            text: host.textContent,
            wire: host.innerHTML,
          };
          projection.dispose(true);
          await test.flush();
          observer.disconnect();
          return {
            mountHtml,
            claimMutations,
            claimed: projection.nodes.length,
            paragraphs: paragraphs.length,
            texts,
            beforeDispose,
            afterDisposeChildren: host.childNodes.length,
          };
        },
        { serverHtml: fixture.rootWire },
      )) as {
        mountHtml: string;
        claimMutations: string[];
        claimed: number;
        paragraphs: number;
        texts: (string | null)[];
        beforeDispose: { identity: boolean; sameNodes: boolean; text: string | null; wire: string };
        afterDisposeChildren: number;
      };
      // The claim adopts the server DOM: no write, no insert, no remove.
      expect(result.claimMutations).toEqual([]);
      expect(result.claimed).toBe(1);
      expect(result.paragraphs).toBe(2);
      expect(result.texts).toEqual(['hello', 'a']);
      expect(result.beforeDispose.identity).toBe(true);
      expect(result.beforeDispose.sameNodes).toBe(true);
      // Claim and mount build the same DOM (comments included: text boundaries).
      expect(result.beforeDispose.wire).toBe(result.mountHtml);
      // The parent's ownership tree owns the imported child region.
      expect(result.afterDisposeChildren).toBe(0);
      expect(fixture.rootWire).toContain('<p class="child">');
    });

    test('(a) claim-then-update refreshes the imported child slot in place', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly createRootRecipe: BrowserApi['createRootRecipe'];
            readonly signal: BrowserApi['signal'];
          }
          const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('a');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const second = host.querySelectorAll('p.child')[1]!;
          const adoptedText = [...second.childNodes].find((node) => node.nodeType === 3) ?? null;
          const firstText = host.querySelectorAll('p.child')[0]!.textContent;
          label.value = 'b';
          await test.flush();
          const updateMutations = observer.take();
          const afterTexts = [...host.querySelectorAll('p.child')].map((p) => p.textContent);
          const identity =
            adoptedText !== null &&
            host.contains(second) &&
            [...second.childNodes].includes(adoptedText) &&
            adoptedText.nodeValue === 'b';
          projection.dispose(true);
          observer.disconnect();
          return {
            claimMutations,
            updateMutations,
            firstText,
            afterTexts,
            identity,
            secondIdentity: host.querySelectorAll('p.child')[1] === undefined,
          };
        },
        { serverHtml: fixture.rootWire },
      )) as {
        claimMutations: string[];
        updateMutations: string[];
        firstText: string | null;
        afterTexts: (string | null)[];
        identity: boolean;
        secondIdentity: boolean;
      };
      expect(result.claimMutations).toEqual([]);
      // One text write, no rebuild: the node adopted at claim time survives.
      expect(result.updateMutations).toEqual(['characterData']);
      expect(result.afterTexts).toEqual(['hello', 'b']);
      expect(result.firstText).toBe('hello');
      expect(result.identity).toBe(true);
      // The disposed projection removed the whole composed region (second ref).
      expect(result.secondIdentity).toBe(true);
    });

    test('(b) disconnect/reconnect retains the root and preserves the composed state', async () => {
      const result = (await page.evaluate(async () => {
        interface Runtime {
          readonly insertRecipe: BrowserApi['insertRecipe'];
          readonly LifetimeScope: BrowserApi['LifetimeScope'];
          readonly createRootRecipe: BrowserApi['createRootRecipe'];
          readonly signal: BrowserApi['signal'];
        }
        const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
        const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
        document.body.innerHTML = '<div id="first"></div><div id="second"></div>';
        const firstHost = document.getElementById('first') as HTMLElement;
        const secondHost = document.getElementById('second') as HTMLElement;
        const label = api.signal('a');
        const scope = new api.LifetimeScope();
        const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
        const projection = api.insertRecipe(scope, recipe, firstHost);
        const root = projection.nodes[0] as Element;
        const mounted = root.textContent;
        label.value = 'b';
        await test.flush();
        const beforeDisconnect = root.textContent;
        root.remove();
        const detached = !root.isConnected;
        // The subscription is owned by the live scope, not by DOM connection.
        label.value = 'c';
        await test.flush();
        const detachedText = root.textContent;
        secondHost.appendChild(root);
        const reattached = root.isConnected && secondHost.firstChild === root;
        label.value = 'd';
        await test.flush();
        const afterReconnect = root.textContent;
        const renderedChild = root.querySelector('p.child') !== null;
        projection.dispose(true);
        const afterDispose = secondHost.childNodes.length;
        return {
          mounted,
          beforeDisconnect,
          detached,
          detachedText,
          reattached,
          afterReconnect,
          renderedChild,
          afterDispose,
        };
      })) as {
        mounted: string | null;
        beforeDisconnect: string | null;
        detached: boolean;
        detachedText: string | null;
        reattached: boolean;
        afterReconnect: string | null;
        renderedChild: boolean;
        afterDispose: number;
      };
      expect(result.mounted).toBe('helloa');
      expect(result.beforeDisconnect).toBe('hellob');
      expect(result.detached).toBe(true);
      // State and subscription survive the disconnection.
      expect(result.detachedText).toBe('helloc');
      expect(result.reattached).toBe(true);
      expect(result.afterReconnect).toBe('hellod');
      expect(result.renderedChild).toBe(true);
      expect(result.afterDispose).toBe(0);
    });

    test('(c) a mismatched child claim fails closed and writes nothing to the borrowed DOM', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly createRootRecipe: BrowserApi['createRootRecipe'];
            readonly signal: BrowserApi['signal'];
          }
          const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          // Corrupt the composed child region: the parent is intact, the child
          // tag is not what the generated claim expects.
          const corrupted = serverHtml.replace('<p class="child">', '<div class="child">');
          document.body.innerHTML = '<div id="broken"></div><div id="recovered"></div>';
          const broken = document.getElementById('broken') as HTMLElement;
          broken.innerHTML = corrupted;
          const before = broken.innerHTML;
          const observer = test.observe(broken);
          const label = api.signal('a');
          const failedScope = new api.LifetimeScope();
          const failedRecipe = api.createRootRecipe(failedScope, {
            props: {},
            bindings: { label },
          });
          let failedCode: string | null = null;
          let failedMessage = '';
          try {
            api.claimRecipe(failedScope, failedRecipe, broken);
          } catch (error) {
            const thrown = error as { code?: string; message?: string };
            failedCode = thrown.code ?? null;
            failedMessage = thrown.message ?? String(error);
          }
          await test.flush();
          const claimMutations = observer.take();
          const after = broken.innerHTML;
          // No partial write and no leaked subscription: a write after the
          // failed claim reaches nothing the failed claim registered.
          label.value = 'zzz';
          await test.flush();
          const postFailureMutations = observer.take();
          observer.disconnect();

          // The parent continues: module-level claim state (the shared cursor)
          // was restored, so a fresh correct claim succeeds with zero writes.
          const recovered = document.getElementById('recovered') as HTMLElement;
          recovered.innerHTML = serverHtml;
          const recoveryObserver = test.observe(recovered);
          const label2 = api.signal('a');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label: label2 } });
          let recoveryError = '';
          try {
            api.claimRecipe(scope, recipe, recovered);
          } catch (error) {
            recoveryError = String(error);
          }
          await test.flush();
          const recoveryMutations = recoveryObserver.take();
          const recoveredTexts = [...recovered.querySelectorAll('p.child')].map(
            (p) => p.textContent,
          );
          label2.value = 'b';
          await test.flush();
          const recoveryUpdate = recoveryObserver.take();
          const updatedTexts = [...recovered.querySelectorAll('p.child')].map((p) => p.textContent);
          recoveryObserver.disconnect();
          return {
            failedCode,
            failedMessage,
            claimMutations,
            unchanged: after === before,
            postFailureMutations,
            recoveryError,
            recoveryMutations,
            recoveredTexts,
            recoveryUpdate,
            updatedTexts,
          };
        },
        { serverHtml: fixture.rootWire },
      )) as {
        failedCode: string | null;
        failedMessage: string;
        claimMutations: string[];
        unchanged: boolean;
        postFailureMutations: string[];
        recoveryError: string;
        recoveryMutations: string[];
        recoveredTexts: (string | null)[];
        recoveryUpdate: string[];
        updatedTexts: (string | null)[];
      };
      expect(result.failedCode).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.failedMessage).toMatch(/expected element 'p'/);
      // Borrowed DOM kept byte-identical; no writes during the failed claim.
      expect(result.claimMutations).toEqual([]);
      expect(result.unchanged).toBe(true);
      // Rolled back: the failed claim's subscriptions are gone.
      expect(result.postFailureMutations).toEqual([]);
      // The parent continues: the next claim succeeds and the child updates.
      expect(result.recoveryError).toBe('');
      expect(result.recoveryMutations).toEqual([]);
      expect(result.recoveredTexts).toEqual(['hello', 'a']);
      expect(result.recoveryUpdate).toEqual(['characterData']);
      expect(result.updatedTexts).toEqual(['hello', 'b']);
    });

    test('(d) two instances of the same parent compose isolated child state', async () => {
      const result = (await page.evaluate(async () => {
        interface Runtime {
          readonly insertRecipe: BrowserApi['insertRecipe'];
          readonly LifetimeScope: BrowserApi['LifetimeScope'];
          readonly createRootRecipe: BrowserApi['createRootRecipe'];
          readonly signal: BrowserApi['signal'];
        }
        const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
        const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
        document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
        const hostA = document.getElementById('a') as HTMLElement;
        const hostB = document.getElementById('b') as HTMLElement;
        const labelA = api.signal('one');
        const labelB = api.signal('two');
        const scope = new api.LifetimeScope();
        const recipeA = api.createRootRecipe(scope, { props: {}, bindings: { label: labelA } });
        const recipeB = api.createRootRecipe(scope, { props: {}, bindings: { label: labelB } });
        const projectionA = api.insertRecipe(scope, recipeA, hostA);
        const projectionB = api.insertRecipe(scope, recipeB, hostB);
        const texts = (host: HTMLElement): (string | null)[] =>
          [...host.querySelectorAll('p.child')].map((p) => p.textContent);
        const initial = { a: texts(hostA), b: texts(hostB) };
        labelA.value = 'ONE';
        await test.flush();
        const afterA = { a: texts(hostA), b: texts(hostB) };
        labelB.value = 'TWO';
        await test.flush();
        const afterB = { a: texts(hostA), b: texts(hostB) };
        const distinctNodes = projectionA.nodes[0] !== projectionB.nodes[0];
        projectionA.dispose(true);
        labelB.value = 'TWO-2';
        await test.flush();
        const afterDisposeA = { a: hostA.childNodes.length, b: texts(hostB) };
        projectionB.dispose(true);
        return {
          initial,
          afterA,
          afterB,
          distinctNodes,
          afterDisposeA,
          bAfterDispose: hostB.childNodes.length,
        };
      })) as {
        initial: { a: (string | null)[]; b: (string | null)[] };
        afterA: { a: (string | null)[]; b: (string | null)[] };
        afterB: { a: (string | null)[]; b: (string | null)[] };
        distinctNodes: boolean;
        afterDisposeA: { a: number; b: (string | null)[] };
        bAfterDispose: number;
      };
      expect(result.initial).toEqual({ a: ['hello', 'one'], b: ['hello', 'two'] });
      expect(result.afterA).toEqual({ a: ['hello', 'ONE'], b: ['hello', 'two'] });
      expect(result.afterB).toEqual({ a: ['hello', 'ONE'], b: ['hello', 'TWO'] });
      expect(result.distinctNodes).toBe(true);
      expect(result.afterDisposeA).toEqual({ a: 0, b: ['hello', 'TWO-2'] });
      expect(result.bAfterDispose).toBe(0);
    });

    test('(e) a light-root and a shadow-root parent share one child module instance', async () => {
      // The emitted graph fact: the child module and its frozen entry exist ONCE
      // even though two parents with different descriptor roots import them.
      expect(occurrences(fixture.browserBundle, '__oe_component_Child = Object.freeze({')).toBe(1);
      expect(occurrences(fixture.browserBundle, `${CHILD_MODULE_ID}#Child`)).toBe(1);
      // The two parents really are different roots, not a copy of one shape.
      expect(fixture.lightCode).toContain('root: "light"');
      expect(fixture.shadowCode).toContain('root: "shadow-open"');

      const result = (await page.evaluate(
        async ({ lightHtml, shadowHtml }: { lightHtml: string; shadowHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly insertRecipe: BrowserApi['insertRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly createLightRootRecipe: BrowserApi['createLightRootRecipe'];
            readonly createShadowRootRecipe: BrowserApi['createShadowRootRecipe'];
            readonly signal: BrowserApi['signal'];
          }
          const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML =
            '<div id="light-claim"></div><div id="shadow-claim"></div>' +
            '<div id="light-mount"></div><div id="shadow-mount"></div>';
          const paragraphTexts = (host: HTMLElement): (string | null)[] =>
            [...host.querySelectorAll('p.child')].map((p) => p.textContent);

          // Claims first (the shared child module's claim cursor is module state:
          // two parents claim it back to back), then mounts.
          const lightLabel = api.signal('light-a');
          const lightHost = document.getElementById('light-claim') as HTMLElement;
          lightHost.innerHTML = lightHtml;
          const lightObserver = test.observe(lightHost);
          const lightScope = new api.LifetimeScope();
          const lightRecipe = api.createLightRootRecipe(lightScope, {
            props: {},
            bindings: { label: lightLabel },
          });
          api.claimRecipe(lightScope, lightRecipe, lightHost);
          await test.flush();
          const lightClaimMutations = lightObserver.take();

          const shadowLabel = api.signal('shadow-a');
          const shadowHost = document.getElementById('shadow-claim') as HTMLElement;
          shadowHost.innerHTML = shadowHtml;
          const shadowObserver = test.observe(shadowHost);
          const shadowScope = new api.LifetimeScope();
          const shadowRecipe = api.createShadowRootRecipe(shadowScope, {
            props: {},
            bindings: { label: shadowLabel },
          });
          api.claimRecipe(shadowScope, shadowRecipe, shadowHost);
          await test.flush();
          const shadowClaimMutations = shadowObserver.take();
          const claimedTexts = {
            light: paragraphTexts(lightHost),
            shadow: paragraphTexts(shadowHost),
          };
          lightLabel.value = 'light-b';
          shadowLabel.value = 'shadow-b';
          await test.flush();
          const lightUpdate = lightObserver.take();
          const shadowUpdate = shadowObserver.take();
          const updatedTexts = {
            light: paragraphTexts(lightHost),
            shadow: paragraphTexts(shadowHost),
          };
          lightObserver.disconnect();
          shadowObserver.disconnect();

          // Mounts: the same module, two hosts, isolated state.
          const mountLightLabel = api.signal('light-m');
          const mountLightScope = new api.LifetimeScope();
          const mountLightRecipe = api.createLightRootRecipe(mountLightScope, {
            props: {},
            bindings: { label: mountLightLabel },
          });
          api.insertRecipe(
            mountLightScope,
            mountLightRecipe,
            document.getElementById('light-mount') as HTMLElement,
          );
          const mountShadowLabel = api.signal('shadow-m');
          const mountShadowScope = new api.LifetimeScope();
          const mountShadowRecipe = api.createShadowRootRecipe(mountShadowScope, {
            props: {},
            bindings: { label: mountShadowLabel },
          });
          api.insertRecipe(
            mountShadowScope,
            mountShadowRecipe,
            document.getElementById('shadow-mount') as HTMLElement,
          );
          mountLightLabel.value = 'light-m2';
          await test.flush();
          const mountTexts = {
            light: paragraphTexts(document.getElementById('light-mount') as HTMLElement),
            shadow: paragraphTexts(document.getElementById('shadow-mount') as HTMLElement),
          };
          const mountedNodes = [
            (document.getElementById('light-mount') as HTMLElement).firstChild,
            (document.getElementById('shadow-mount') as HTMLElement).firstChild,
          ];
          lightScope.dispose(true);
          shadowScope.dispose(true);
          mountLightScope.dispose(true);
          mountShadowScope.dispose(true);
          return {
            lightClaimMutations,
            shadowClaimMutations,
            claimedTexts,
            lightUpdate,
            shadowUpdate,
            updatedTexts,
            mountTexts,
            distinctMountNodes: mountedNodes[0] !== mountedNodes[1],
          };
        },
        { lightHtml: fixture.lightWire, shadowHtml: fixture.shadowWire },
      )) as {
        lightClaimMutations: string[];
        shadowClaimMutations: string[];
        claimedTexts: { light: (string | null)[]; shadow: (string | null)[] };
        lightUpdate: string[];
        shadowUpdate: string[];
        updatedTexts: { light: (string | null)[]; shadow: (string | null)[] };
        mountTexts: { light: (string | null)[]; shadow: (string | null)[] };
        distinctMountNodes: boolean;
      };
      expect(result.lightClaimMutations).toEqual([]);
      expect(result.shadowClaimMutations).toEqual([]);
      expect(result.claimedTexts).toEqual({ light: ['light-a'], shadow: ['shadow-a'] });
      expect(result.lightUpdate).toEqual(['characterData']);
      expect(result.shadowUpdate).toEqual(['characterData']);
      expect(result.updatedTexts).toEqual({ light: ['light-b'], shadow: ['shadow-b'] });
      expect(result.mountTexts).toEqual({ light: ['light-m2'], shadow: ['shadow-m'] });
      expect(result.distinctMountNodes).toBe(true);
    });

    test('the imported child refreshes its prop slot through host.propDeps', async () => {
      const result = (await page.evaluate(async () => {
        interface Runtime {
          readonly insertRecipe: BrowserApi['insertRecipe'];
          readonly LifetimeScope: BrowserApi['LifetimeScope'];
          readonly signal: BrowserApi['signal'];
          readonly childEntry: BrowserApi['childEntry'];
        }
        const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
        const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
        const label = api.signal('a');
        document.body.innerHTML = '<div id="container"></div>';
        const container = document.getElementById('container') as HTMLElement;
        const scope = new api.LifetimeScope();
        const host = { bindings: {}, propDeps: [label] };
        const props = {
          get label() {
            return label.value;
          },
        };
        const nodes = api.childEntry.mount(scope, props, host);
        for (const node of nodes) container.appendChild(node);
        const child = container.firstChild as Element;
        const observer = test.observe(container);
        const before = container.textContent;
        label.value = 'b';
        await test.flush();
        const mutations = observer.take();
        const after = container.textContent;
        const identity = container.firstChild === child;
        scope.dispose(true);
        observer.disconnect();
        return { before, after, mutations, identity };
      })) as {
        before: string | null;
        after: string | null;
        mutations: string[];
        identity: boolean;
      };
      expect(result.before).toBe('a');
      expect(result.after).toBe('b');
      // One text write, no rebuild: the node identity survives (per-read getter).
      expect(result.mutations).toEqual(['characterData']);
      expect(result.identity).toBe(true);
    });
  });
}
