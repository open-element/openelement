/**
 * B2 first slice — cross-module function-component composition in real Chromium
 * (LOCAL, chromium only; the repository's browser-harness rule).
 *
 * The two emitted modules are built by the REAL Vite graph: the parent island's
 * `import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";`
 * resolves to the child recipe module, and both import the closed leaf-runtime
 * entry. No hand-written adapter, no second registry.
 *
 * Rows:
 *
 * - Node produces the parent island's `<Root>__ssr` bytes; the browser parser
 *   owns the node shape; the parent's generated claim calls the imported child
 *   claim with its live cursor and adopts the server nodes with ZERO
 *   claim-period DOM mutations.
 * - Claim and mount produce the same DOM (the mount comparison is a real mount
 *   of the same emitted module, not a lookalike string).
 * - The parent's range cleanup owns the composed region: `dispose(true)`
 *   removes the parent and the imported child nodes in one ownership tree.
 * - The imported child's per-read props refresh works through `host.propDeps`:
 *   a signal write updates the child's text slot exactly once, keeping the node
 *   identity, with no parent-module signal involved.
 *
 * If Chromium/Playwright is unavailable locally the suite reports the skip
 * reason and passes no evidence.
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const PARENT_FILE = '/proj/app/islands/root.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';
const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;

const CHILD_SOURCE = `export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

/** One static text/attribute child and one primitive dynamic prop. */
const PARENT_SOURCE = `${SIDECAR}import { Child } from './child.tsx';
export default function Root() {
  return <div class="root"><Child label="hello" /><Child label="world" /></div>;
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

interface NodeSide {
  readonly ssr: (props: Record<string, unknown>, host: Record<string, unknown>) => string;
  readonly childEntry: unknown;
}

interface BrowserApi {
  readonly createRecipe: (...args: unknown[]) => unknown;
  readonly insertRecipe: (...args: unknown[]) => { readonly nodes: readonly Node[] };
  readonly claimRecipe: (...args: unknown[]) => {
    readonly nodes: readonly Node[];
    dispose(detach?: boolean): void;
  };
  readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
  readonly signal: <T>(value: T) => { value: T };
  readonly Root__ssr: (props: Record<string, unknown>, host: Record<string, unknown>) => string;
  readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly childEntry: {
    mount(
      scope: unknown,
      props: Record<string, unknown>,
      host: Record<string, unknown>,
    ): readonly Node[];
    claim: unknown;
    ssr: unknown;
  };
}

/**
 * Playwright/Chromium is a LOCAL capability: the harness is unavailable on a
 * machine without the browser, and this suite then records a SKIP (no browser
 * evidence claimed) instead of failing. The availability probe is a top-level
 * await so `describe.skipIf` can decide at collection time.
 */
let chromiumLauncher: (typeof import('playwright'))['chromium'] | null = null;
let unavailableReason = '';
try {
  chromiumLauncher = (await import('playwright')).chromium;
} catch (error) {
  unavailableReason = error instanceof Error ? error.message : String(error);
}

test.runIf(chromiumLauncher === null)(
  'cross-module browser evidence SKIPPED: Chromium/Playwright unavailable',
  () => {
    console.log(
      `[B2-cross-module] SKIPPED — no local Chromium/Playwright harness: ${unavailableReason}`,
    );
  },
);

let bundleDir = '';
let browserBundle = '';
let parentWire = '';

describe.skipIf(chromiumLauncher === null)('cross-module composition in real Chromium', () => {
  let browser: import('playwright').Browser | null = null;

  beforeAll(async () => {
    const child = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
      recipeModule: { components: ['Child'] },
    });
    const parent = compileGeneratedElementCrossModuleIfAdmitted(PARENT_SOURCE, PARENT_FILE, {
      site: { tag: 'x-root' },
      componentModules: (specifier) =>
        specifier === './child.tsx' ? { moduleId: CHILD_MODULE_ID, components: ['Child'] } : null,
    });
    if (child === null || parent === null) {
      throw new Error('the lanes did not compile the cross-module fixture');
    }
    bundleDir = mkdtempSync(join(tmpdir(), 'oe-b2-cross-module-'));
    // The emitted modules are written under the authored file names, so the
    // parent's authored specifier is resolved by the real Vite graph. This file
    // owns the LEAF composition contract; the appended CE tail (descriptor,
    // shell import, class registration) is covered by the generated-element
    // browser suites and is not part of the cross-module ABI under test.
    const parentLeaf = parent.code.split('\n// ---- generated native element (M09-1) ----')[0]!;
    writeFileSync(join(bundleDir, 'child.tsx'), child.code);
    writeFileSync(join(bundleDir, 'root.js'), parentLeaf);
    const imports = [
      `import { createRecipe, insertRecipe, claimRecipe } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
      `import { LifetimeScope } from ${JSON.stringify(LIFETIME_SCOPE_ENTRY)};`,
      `import { signal } from ${JSON.stringify(SIGNAL_ENTRY)};`,
      `import { Root__ssr, createRootRecipe } from './root.js';`,
      `import { __oe_component_Child } from './child.tsx';`,
    ].join('\n');
    writeFileSync(
      join(bundleDir, 'browser.ts'),
      `${imports}\n(globalThis as any).__oeCrossModule = { Root__ssr, createRootRecipe, childEntry: __oe_component_Child, createRecipe, insertRecipe, claimRecipe, LifetimeScope, signal };\n`,
    );
    writeFileSync(
      join(bundleDir, 'node.ts'),
      `${imports}\nexport { Root__ssr, __oe_component_Child as childEntry };\n`,
    );
    const alias = { [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY };
    const built = await build({
      configFile: false,
      root: bundleDir,
      logLevel: 'silent',
      resolve: { alias },
      build: {
        write: false,
        minify: false,
        lib: {
          entry: join(bundleDir, 'browser.ts'),
          formats: ['iife'],
          name: '__oeCrossModuleBundle',
          fileName: () => 'browser.js',
        },
      },
    });
    const browserOutput = (
      Array.isArray(built) ? built[0]!.output : (built as { output: unknown[] }).output
    ) as Array<{
      type: string;
      code?: string;
    }>;
    const browserChunk = browserOutput.find((item) => item.type === 'chunk');
    if (browserChunk?.code === undefined) throw new Error('browser bundle produced no chunk');
    browserBundle = browserChunk.code;
    const nodeBuilt = await build({
      configFile: false,
      root: bundleDir,
      logLevel: 'silent',
      resolve: { alias },
      build: {
        write: false,
        minify: false,
        lib: { entry: join(bundleDir, 'node.ts'), formats: ['es'], fileName: () => 'node.js' },
      },
    });
    const nodeOutput = (
      Array.isArray(nodeBuilt) ? nodeBuilt[0]!.output : (nodeBuilt as { output: unknown[] }).output
    ) as Array<{
      type: string;
      code?: string;
    }>;
    const nodeChunk = nodeOutput.find((item) => item.type === 'chunk');
    if (nodeChunk?.code === undefined) throw new Error('node bundle produced no chunk');
    const nodeModulePath = join(bundleDir, 'node.mjs');
    writeFileSync(nodeModulePath, nodeChunk.code);
    const nodeModule = (await import(/* @vite-ignore */ nodeModulePath)) as {
      Root__ssr: NodeSide['ssr'];
      childEntry: unknown;
    };
    // Zero-argument components keep the parameterless producer form; the host
    // record is the leaf's `{bindings}` shape.
    parentWire = nodeModule.Root__ssr({}, { bindings: {} });
    browser = await chromiumLauncher!.launch();
    console.log(`[B2-cross-module] engine=chromium version=${browser.version()} LOCAL`);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
  });

  test('SSR bytes parse into the claimed region with zero claim-period mutations', async () => {
    const page = await browser!.newPage();
    await page.addScriptTag({ content: browserBundle });
    const result = (await page.evaluate(
      async ({ serverHtml }: { serverHtml: string }) => {
        interface Runtime {
          readonly claimRecipe: BrowserApi['claimRecipe'];
          readonly insertRecipe: BrowserApi['insertRecipe'];
          readonly LifetimeScope: BrowserApi['LifetimeScope'];
          readonly createRootRecipe: BrowserApi['createRootRecipe'];
        }
        const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
        const flush = async (): Promise<void> => {
          for (let index = 0; index < 4; index += 1) await Promise.resolve();
        };
        // MutationObserver notifications are DELIVERED as microtasks, so a
        // flush before `takeRecords` would otherwise lose them in the callback;
        // collect both channels.
        const delivered: string[] = [];
        const takeMutations = (observer: MutationObserver): string[] => [
          ...delivered.splice(0),
          ...observer.takeRecords().map((record) => record.type),
        ];
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        host.innerHTML = serverHtml;
        const root = host.firstChild as Element;
        const observer = new MutationObserver((records) => {
          for (const record of records) delivered.push(record.type);
        });
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        observer.takeRecords();

        const mountScope = new api.LifetimeScope();
        const mountRecipe = api.createRootRecipe(mountScope, { props: {}, bindings: {} });
        const mountContainer = document.createElement('div');
        api.insertRecipe(mountScope, mountRecipe, mountContainer);
        const mountHtml = mountContainer.innerHTML;
        mountScope.dispose(true);

        const scope = new api.LifetimeScope();
        const recipe = api.createRootRecipe(scope, { props: {}, bindings: {} });
        const projection = api.claimRecipe(scope, recipe, host);
        await flush();
        const claimMutations = takeMutations(observer);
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
        await flush();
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
      { serverHtml: parentWire },
    )) as {
      mountHtml: string;
      claimMutations: string[];
      claimed: number;
      paragraphs: number;
      texts: (string | null)[];
      beforeDispose: { identity: boolean; sameNodes: boolean; text: string | null; wire: string };
      afterDisposeChildren: number;
    };
    await page.close();
    // The claim adopts the server DOM: no write, no insert, no remove.
    expect(result.claimMutations).toEqual([]);
    expect(result.claimed).toBe(1);
    expect(result.paragraphs).toBe(2);
    expect(result.texts).toEqual(['hello', 'world']);
    expect(result.beforeDispose.identity).toBe(true);
    expect(result.beforeDispose.sameNodes).toBe(true);
    // Claim and mount build the same DOM (comments included: text boundaries).
    expect(result.beforeDispose.wire).toBe(result.mountHtml);
    // The parent's ownership tree owns the imported child region.
    expect(result.afterDisposeChildren).toBe(0);
    expect(parentWire).toContain('<p class="child">');
  });

  test('the imported child refreshes its prop slot through host.propDeps', async () => {
    const page = await browser!.newPage();
    await page.addScriptTag({ content: browserBundle });
    const result = (await page.evaluate(async () => {
      interface Runtime {
        readonly createRecipe: BrowserApi['createRecipe'];
        readonly insertRecipe: BrowserApi['insertRecipe'];
        readonly claimRecipe: BrowserApi['claimRecipe'];
        readonly LifetimeScope: BrowserApi['LifetimeScope'];
        readonly signal: BrowserApi['signal'];
        readonly childEntry: BrowserApi['childEntry'];
      }
      const api = (globalThis as unknown as { __oeCrossModule: Runtime }).__oeCrossModule;
      const flush = async (): Promise<void> => {
        for (let index = 0; index < 4; index += 1) await Promise.resolve();
      };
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
      const delivered: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) delivered.push(record.type);
      });
      observer.observe(container, { subtree: true, childList: true, characterData: true });
      observer.takeRecords();
      const before = container.textContent;
      label.value = 'b';
      await flush();
      const mutations = [
        ...delivered.splice(0),
        ...observer.takeRecords().map((record) => record.type),
      ];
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
    await page.close();
    expect(result.before).toBe('a');
    expect(result.after).toBe('b');
    // One text write, no rebuild: the node identity survives (per-read getter).
    expect(result.mutations).toEqual(['characterData']);
    expect(result.identity).toBe(true);
  });
});
