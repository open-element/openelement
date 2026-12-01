/**
 * A18-06 / #1818 — `props.children` across the emitted recipe entry and depth-2
 * recipe composition, in a real engine across the repository matrix.
 *
 * The fixture is the same real Vite graph shape as the B2 suite
 * (`generated-element.cross-module.browser.test.ts`): the parent's emitted
 * `children: __oe_recipeN` crosses the static import into the child's recipe
 * module, the child's claim hands its live cursor back to the parent's
 * claim-time recipe, and the grandchild chain is two frozen-entry imports deep.
 * The Node-side bytes come from the emitted producers, never from hand-built
 * HTML.
 *
 * Engine matrix: the same `OE_BROWSER_MATRIX` contract as the B2 suite
 * (default chromium; `firefox`/`webkit` pin one engine; `full` runs all three).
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

const LIGHT_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true });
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
  readonly createChildrenRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly createDeepRootRecipe: (owner: unknown, host: unknown) => unknown;
}

const fixtureRoots: string[] = [];
let childrenFixture: ChildrenFixture;

interface BuildOutput {
  readonly output: Array<{ type: string; code?: string }>;
}

function firstChunk(built: unknown): string {
  const output = (
    Array.isArray(built) ? built[0]!.output : (built as BuildOutput).output
  ) as Array<{ type: string; code?: string }>;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the fixture build produced no chunk');
  return chunk.code;
}

/** The leaf composition half of one emitted generated-element module. */
function parentLeaf(code: string): string {
  return code.split('\n// ---- generated native element (M09-1) ----')[0]!;
}

/** A18-06 / #1818: children projection + depth-2, the same real Vite graph. */
const CHILDREN_CHILD_SOURCE = `export function Frame(props: { label: string }) {
  return <p class="frame">head:{props.label}<span class="slot">{props.children}</span></p>;
}
`;

const GRANDCHILD_SOURCE = `export function Leaf(props: { label: string }) {
  return <i class="leaf">{props.label}</i>;
}
`;

const DEPTH2_MID_SOURCE = `import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><b class="own">{props.label}</b></section>;
}
`;

const CHILDREN_ROOT_SOURCE = `${LIGHT_SIDECAR}import { Frame } from './child.tsx';
import { signal } from '@openelement/element';
export default function Root() {
  const label = signal('a');
  return <main class="root"><Frame label="frame"><b class="only">{label.value}</b>tail</Frame><span class="after">after</span></main>;
}
`;

const DEPTH2_ROOT_SOURCE = `${LIGHT_SIDECAR}import { Mid } from './mid.tsx';
import { signal } from '@openelement/element';
export default function DeepRoot() {
  const label = signal('deep-a');
  return <div class="deep"><Mid label={label.value} /><span class="after">z</span></div>;
}
`;

interface ChildrenFixture {
  /** Node SSR bytes of the children-composing parent (real emitted producer). */
  readonly childrenWire: string;
  /** Node SSR bytes of the parent→child→grandchild chain. */
  readonly depth2Wire: string;
  readonly browserBundle: string;
}

/**
 * The children/depth-2 fixture: the SAME real Vite graph shape as the B2
 * fixture, with the caller-owned children recipe crossing the emitted import and
 * a second module boundary in the grandchild chain.
 */
async function buildChildrenFixture(): Promise<ChildrenFixture> {
  const child = compileGeneratedRecipeModuleIfAdmitted(
    CHILDREN_CHILD_SOURCE,
    '/proj/app/islands/child.tsx',
    {
      recipeModule: { components: ['Frame'], children: ['Frame'] },
      crossModuleChildren: true,
    },
  );
  if (child === null) throw new Error('the recipe lane refused the children child fixture');
  const grand = compileGeneratedRecipeModuleIfAdmitted(
    GRANDCHILD_SOURCE,
    '/proj/app/islands/grand.tsx',
    { recipeModule: { components: ['Leaf'] }, crossModuleChildren: true },
  );
  if (grand === null) throw new Error('the recipe lane refused the grandchild fixture');
  const mid = compileGeneratedRecipeModuleIfAdmitted(
    DEPTH2_MID_SOURCE,
    '/proj/app/islands/mid.tsx',
    {
      recipeModule: { components: ['Mid'] },
      crossModuleChildren: true,
      componentModules: (specifier: string) =>
        specifier === './grand.tsx'
          ? { moduleId: 'app/islands/grand.tsx', components: ['Leaf'] }
          : null,
    },
  );
  if (mid === null) throw new Error('the recipe lane refused the depth-2 mid fixture');
  const childrenRoot = compileGeneratedElementCrossModuleIfAdmitted(
    CHILDREN_ROOT_SOURCE,
    '/proj/app/islands/root-children.tsx',
    {
      site: { tag: 'x-children-root', root: 'light' },
      componentModules: (specifier: string) =>
        specifier === './child.tsx'
          ? {
              moduleId: 'app/islands/child.tsx',
              components: ['Frame'],
              children: ['Frame'],
            }
          : null,
    },
  );
  if (childrenRoot === null) throw new Error('the island lane refused the children root');
  const depth2Root = compileGeneratedElementCrossModuleIfAdmitted(
    DEPTH2_ROOT_SOURCE,
    '/proj/app/islands/root-depth2.tsx',
    {
      site: { tag: 'x-depth2-root', root: 'light' },
      componentModules: (specifier: string) =>
        specifier === './mid.tsx' ? { moduleId: 'app/islands/mid.tsx', components: ['Mid'] } : null,
    },
  );
  if (depth2Root === null) throw new Error('the island lane refused the depth-2 root');

  const dir = mkdtempSync(join(tmpdir(), 'oe-a18-06-children-'));
  fixtureRoots.push(dir);
  writeFileSync(join(dir, 'child.tsx'), child.code);
  writeFileSync(join(dir, 'grand.tsx'), grand.code);
  writeFileSync(join(dir, 'mid.tsx'), mid.code);
  writeFileSync(join(dir, 'root-children.js'), parentLeaf(childrenRoot.code));
  writeFileSync(join(dir, 'root-depth2.js'), parentLeaf(depth2Root.code));
  const imports = [
    `import { createRecipe, insertRecipe, claimRecipe } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
    `import { LifetimeScope } from ${JSON.stringify(LIFETIME_SCOPE_ENTRY)};`,
    `import { signal } from ${JSON.stringify(SIGNAL_ENTRY)};`,
    `import { createRootRecipe as createChildrenRootRecipe, Root__ssr } from './root-children.js';`,
    `import { createDeepRootRecipe, DeepRoot__ssr } from './root-depth2.js';`,
    `import { __oe_component_Frame } from './child.tsx';`,
    `import { __oe_component_Mid } from './mid.tsx';`,
    `import { __oe_component_Leaf } from './grand.tsx';`,
  ].join('\n');
  writeFileSync(
    join(dir, 'browser.ts'),
    `${imports}\n(globalThis as unknown as { __oeChildren: unknown }).__oeChildren = { createRecipe, insertRecipe, claimRecipe, ` +
      `LifetimeScope, signal, createChildrenRootRecipe, createDeepRootRecipe, frameEntry: __oe_component_Frame, ` +
      `midEntry: __oe_component_Mid, leafEntry: __oe_component_Leaf };\n`,
  );
  writeFileSync(join(dir, 'node.ts'), `${imports}\nexport { Root__ssr, DeepRoot__ssr };\n`);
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
        name: '__oeChildrenBundle',
        fileName: () => 'browser.js',
      },
    },
  });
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
    DeepRoot__ssr: (props: Record<string, unknown>, host: unknown) => string;
  };
  const host = { bindings: {} };
  return {
    childrenWire: nodeModule.Root__ssr({}, host),
    depth2Wire: nodeModule.DeepRoot__ssr({}, host),
    browserBundle: firstChunk(browserBuilt),
  };
}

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

beforeAll(async () => {
  childrenFixture = await buildChildrenFixture();
}, 180_000);

afterAll(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * A18-06 / #1818 — the caller-owned `props.children` recipe across the emitted
 * import, and the depth-2 parent → child → grandchild chain, in a real engine.
 *
 * The fixture is the same real Vite graph shape as the B2 suite: the parent's
 * emitted `children: __oe_recipeN` crosses the static import into the child's
 * recipe module, the child's claim hands its live cursor back to the parent's
 * claim-time recipe, and the grandchild chain is two frozen-entry imports deep.
 * The Node-side bytes come from the emitted producers, never from hand-built
 * HTML.
 */
for (const engine of MATRIX) {
  describe(`cross-module props.children + depth-2 in real ${engine.name}`, () => {
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
      browser = await engine.launch();
      console.log(`[A18-06-children] engine=${engine.name} version=${browser.version()} LOCAL`);
      page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: childrenFixture.browserBundle });
      await page.addScriptTag({ content: PAGE_HELPERS });
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('SSR children bytes are claimed in place with the server node identity', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly insertRecipe: BrowserApi['insertRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly signal: BrowserApi['signal'];
            readonly createChildrenRootRecipe: (owner: unknown, host: unknown) => unknown;
          }
          const api = (globalThis as unknown as { __oeChildren: Runtime }).__oeChildren;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div><div id="mount"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);

          // Mount parity: the same emitted module mounted into a container.
          const mountScope = new api.LifetimeScope();
          const mountRecipe = api.createChildrenRootRecipe(mountScope, {
            props: {},
            bindings: { label: api.signal('a') },
          });
          const mountContainer = document.getElementById('mount') as HTMLElement;
          api.insertRecipe(mountScope, mountRecipe, mountContainer);
          const mountHtml = mountContainer.innerHTML;
          mountScope.dispose(true);

          const scope = new api.LifetimeScope();
          const recipe = api.createChildrenRootRecipe(scope, {
            props: {},
            bindings: { label: api.signal('a') },
          });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const main = host.firstChild;
          const frame = host.querySelector('p.frame');
          const slot = host.querySelector('span.slot');
          const only = host.querySelector('b.only');
          const below =
            only === null
              ? null
              : ([...only.childNodes].find((node) => node.nodeType === 3) ?? null);
          const beforeDispose = {
            text: host.textContent,
            wire: host.innerHTML,
            frameIdentity:
              frame !== null && main !== null && main.contains(frame) && host.firstChild === main,
            slotChildren: slot === null ? -1 : slot.childNodes.length,
          };
          projection.dispose(true);
          await test.flush();
          observer.disconnect();
          return {
            mountHtml,
            claimMutations,
            claimed: projection.nodes.length,
            beforeDispose,
            childTextNodeAdopted: below !== null && below.nodeValue === 'a',
            afterDisposeChildren: host.childNodes.length,
          };
        },
        { serverHtml: childrenFixture.childrenWire },
      )) as {
        mountHtml: string;
        claimMutations: string[];
        claimed: number;
        beforeDispose: {
          text: string | null;
          wire: string;
          frameIdentity: boolean;
          slotChildren: number;
        };
        childTextNodeAdopted: boolean;
        afterDisposeChildren: number;
      };
      // A claim adopts the server bytes: no write, insert or remove.
      expect(result.claimMutations).toEqual([]);
      expect(result.claimed).toBe(1);
      expect(result.beforeDispose.text).toBe('head:frameatailafter');
      expect(result.beforeDispose.frameIdentity).toBe(true);
      expect(result.beforeDispose.slotChildren).toBeGreaterThan(0);
      expect(result.childTextNodeAdopted).toBe(true);
      // Claim and mount build the same DOM (comments included).
      expect(result.beforeDispose.wire).toBe(result.mountHtml);
      // Disposing the parent projection releases the child-owned region.
      expect(result.afterDisposeChildren).toBe(0);
      expect(childrenFixture.childrenWire).toContain('class="frame"');
      expect(childrenFixture.childrenWire).toContain('class="slot"');
      expect(childrenFixture.childrenWire).toContain('class="only"');
    });

    test('a parent signal write refreshes the projected children text in place', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly signal: BrowserApi['signal'];
            readonly createChildrenRootRecipe: (owner: unknown, host: unknown) => unknown;
          }
          const api = (globalThis as unknown as { __oeChildren: Runtime }).__oeChildren;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('a');
          const scope = new api.LifetimeScope();
          const recipe = api.createChildrenRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const only = host.querySelector('b.only')!;
          const adoptedText = [...only.childNodes].find((node) => node.nodeType === 3) ?? null;
          label.value = 'b';
          await test.flush();
          const updateMutations = observer.take();
          const identity =
            host.contains(only) &&
            adoptedText !== null &&
            [...only.childNodes].includes(adoptedText) &&
            adoptedText.nodeValue === 'b';
          const texts = {
            frame: host.querySelector('p.frame')?.textContent,
            after: host.querySelector('span.after')?.textContent,
          };
          projection.dispose(true);
          observer.disconnect();
          return { claimMutations, updateMutations, identity, texts };
        },
        { serverHtml: childrenFixture.childrenWire },
      )) as {
        claimMutations: string[];
        updateMutations: string[];
        identity: boolean;
        texts: { frame: string | null | undefined; after: string | null | undefined };
      };
      expect(result.claimMutations).toEqual([]);
      // Exactly one text write inside the projected children region.
      expect(result.updateMutations).toEqual(['characterData']);
      expect(result.identity).toBe(true);
      expect(result.texts.frame).toBe('head:framebtail');
      expect(result.texts.after).toBe('after');
    });

    test('a corrupted children region fails closed without touching borrowed DOM', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly signal: BrowserApi['signal'];
            readonly createChildrenRootRecipe: (owner: unknown, host: unknown) => unknown;
          }
          const api = (globalThis as unknown as { __oeChildren: Runtime }).__oeChildren;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          // The children content is the caller-owned recipe's range: corrupt the
          // projected <b> into a <div> and the parent's claim-time recipe must
          // reject the borrowed bytes before any write.
          const corrupted = serverHtml.replace('<b class="only">', '<div class="only">');
          document.body.innerHTML = '<div id="broken"></div>';
          const broken = document.getElementById('broken') as HTMLElement;
          broken.innerHTML = corrupted;
          const before = broken.innerHTML;
          const observer = test.observe(broken);
          const label = api.signal('a');
          const scope = new api.LifetimeScope();
          const recipe = api.createChildrenRootRecipe(scope, { props: {}, bindings: { label } });
          let failedCode: string | null = null;
          try {
            api.claimRecipe(scope, recipe, broken);
          } catch (error) {
            failedCode = (error as { code?: string }).code ?? null;
          }
          await test.flush();
          const claimMutations = observer.take();
          const unchanged = broken.innerHTML === before;
          // No leaked subscription from the rolled-back claim.
          label.value = 'zzz';
          await test.flush();
          const postFailureMutations = observer.take();
          observer.disconnect();
          return { failedCode, claimMutations, unchanged, postFailureMutations };
        },
        { serverHtml: childrenFixture.childrenWire },
      )) as {
        failedCode: string | null;
        claimMutations: string[];
        unchanged: boolean;
        postFailureMutations: string[];
      };
      expect(result.failedCode).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.claimMutations).toEqual([]);
      expect(result.unchanged).toBe(true);
      expect(result.postFailureMutations).toEqual([]);
    });

    test('depth-2 parent → child → grandchild claims in place and disposes', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime {
            readonly claimRecipe: BrowserApi['claimRecipe'];
            readonly LifetimeScope: BrowserApi['LifetimeScope'];
            readonly signal: BrowserApi['signal'];
            readonly createDeepRootRecipe: (owner: unknown, host: unknown) => unknown;
          }
          const api = (globalThis as unknown as { __oeChildren: Runtime }).__oeChildren;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('deep-a');
          const scope = new api.LifetimeScope();
          const recipe = api.createDeepRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const leaf = host.querySelector('i.leaf')!;
          const midSection = host.querySelector('section.mid')!;
          const adoptedLeafText = [...leaf.childNodes].find((node) => node.nodeType === 3) ?? null;
          const adopted = {
            leafText: leaf.textContent,
            ownText: host.querySelector('b.own')?.textContent,
            sectionIdentity: host.contains(midSection),
          };
          label.value = 'deep-b';
          await test.flush();
          const updateMutations = observer.take();
          const identity =
            host.contains(leaf) &&
            adoptedLeafText !== null &&
            [...leaf.childNodes].includes(adoptedLeafText) &&
            adoptedLeafText.nodeValue === 'deep-b';
          const updated = {
            leafText: leaf.textContent,
            ownText: host.querySelector('b.own')?.textContent,
            afterText: host.querySelector('span.after')?.textContent,
          };
          projection.dispose(true);
          await test.flush();
          observer.disconnect();
          return {
            claimMutations,
            claimed: projection.nodes.length,
            adopted,
            updateMutations,
            identity,
            updated,
            afterDispose: host.childNodes.length,
          };
        },
        { serverHtml: childrenFixture.depth2Wire },
      )) as {
        claimMutations: string[];
        claimed: number;
        adopted: { leafText: string | null; ownText: string | null; sectionIdentity: boolean };
        updateMutations: string[];
        identity: boolean;
        updated: { leafText: string | null; ownText: string | null; afterText: string | null };
        afterDispose: number;
      };
      expect(result.claimMutations).toEqual([]);
      expect(result.claimed).toBe(1);
      expect(result.adopted).toEqual({
        leafText: 'deep-a',
        ownText: 'deep-a',
        sectionIdentity: true,
      });
      // One text write per prop-dependent slot, no rebuild: both the grandchild
      // text and the child's own text refresh through host.propDeps across two
      // module boundaries.
      expect(result.updateMutations).toEqual(['characterData', 'characterData']);
      expect(result.identity).toBe(true);
      expect(result.updated).toEqual({
        leafText: 'deep-b',
        ownText: 'deep-b',
        afterText: 'z',
      });
      expect(result.afterDispose).toBe(0);
    });
  });
}
