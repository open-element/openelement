/**
 * A18-06 / #1818 increment B — a cross-module recipe child's OWN state in a real
 * engine: SSR → claim → update → dispose, independent instances.
 *
 * The fixture is the shipped B2 shape: a light generated island root imports one
 * shared recipe module and renders it as JSX; the child owns a `signal`, a
 * `computed`, a setup snapshot, a `ref` handle and an event write path. The
 * child's resources are per-projection (created by its own mount/claim body and
 * by its SSR producer) and their subscriptions are registered on the projection
 * scope the parent created, so the parent's dispose releases them with its own.
 *
 * Asserted here (real engine, emitted modules — never hand-built):
 *
 * - SSR bytes carry the child's deterministic initial state;
 * - claim adopts those bytes IN PLACE with zero mutations, keeps the server node
 *   identity, opens the child's subscriptions exactly once and does not re-run
 *   the mount-only side effect (one event listener: one click is one increment);
 * - a child-state write renders ONLY the child's own slots (two text writes, the
 *   parent's own slot unchanged);
 * - a parent-prop write refreshes the child's prop-dependent slot THROUGH the
 *   shipped propDeps channel (one text write; the child's own-state slots and
 *   snapshot unchanged);
 * - dispose releases every subscription the claim opened (a later write is a
 *   no-op) and removing the projection leaves the host empty;
 * - two instances keep independent state and dispose independently;
 * - a corrupted child region fails closed with the shipped claim-mismatch code,
 *   borrowed DOM untouched and no leaked subscription.
 *
 * Engine matrix: the same `OE_BROWSER_MATRIX` contract as the sibling suites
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
export const openElement = defineIslandConfig({ root: 'light', ssr: true, properties: { label: { default: '' } } });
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
const OBSERVABILITY_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/runtime/observability.ts',
);

const CHILD_FILE = '/proj/app/components/counter.tsx';
const CHILD_MODULE_ID = 'app/components/counter.tsx';
const PARENT_FILE = '/proj/app/islands/root.tsx';

/**
 * The own-state child: a signal (2), its derivation, a setup snapshot of a prop,
 * a ref handle over the input, and an event handler that writes the signal and
 * focuses the adopted node through the handle.
 */
const CHILD_SOURCE = `import { computed, ref, signal } from '@openelement/element';
export function Counter(props: { label: string }) {
  const count = signal(2);
  const doubled = computed(() => count.value * 2);
  const snapshot = props.label.toUpperCase();
  const box = ref();
  return (
    <section class="counter">
      <b class="own">{count.value}:{doubled.value}:{snapshot}:{props.label}</b>
      <input class="field" ref={box} value={props.label} />
      <button class="bump" onClick={() => { count.value = count.value + 1; box.current?.focus(); }}>+</button>
    </section>
  );
}
`;

/** The light island root: its own signal slot + one shared child reference. */
const PARENT_SOURCE = `${LIGHT_SIDECAR}import { signal } from '@openelement/element';
import { Counter } from './counter.tsx';
export default function Root(props: { label: string }) {
  const label = signal('p');
  return (
    <div class="root">
      <b class="parent-own">{label.value}</b>
      <Counter label={label.value} />
    </div>
  );
}
`;

interface Engine {
  readonly name: string;
  readonly launch: () => Promise<Browser>;
}

/** Same OE_BROWSER_MATRIX contract as vitest.config.ts / the sibling suites. */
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
  readonly LifetimeScope: new () => {
    child(): unknown;
    dispose(detach?: boolean): void;
  };
  readonly signal: <T>(value: T) => { value: T };
  readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly probe: {
    snapshot(): {
      readonly subscriptions: number;
      readonly unsubscribed: number;
    };
  };
}

/** One page-side helper record: microtask flush + mutation observation. */
interface PageTestHelpers {
  flush(): Promise<void>;
  observe(target: Node): { take(): string[]; disconnect(): void };
}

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

const fixtureRoots: string[] = [];
let ownStateFixture: OwnStateFixture;

interface OwnStateFixture {
  /** SSR bytes of the parent island (child initial state included). */
  readonly wire: string;
  readonly browserBundle: string;
}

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

/** The leaf half of one emitted generated-element module (no CE tail). */
function parentLeaf(code: string): string {
  return code.split('\n// ---- generated native element (M09-1) ----')[0]!;
}

async function buildOwnStateFixture(): Promise<OwnStateFixture> {
  const child = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
    recipeModule: { components: ['Counter'] },
    ownState: true,
  });
  if (child === null) throw new Error('the recipe lane refused the own-state child fixture');
  const parent = compileGeneratedElementCrossModuleIfAdmitted(PARENT_SOURCE, PARENT_FILE, {
    site: { tag: 'x-own-state-root' },
    componentModules: (specifier: string) =>
      specifier === './counter.tsx' ? { moduleId: CHILD_MODULE_ID, components: ['Counter'] } : null,
  });
  if (parent === null) throw new Error('the island lane refused the own-state parent fixture');

  const dir = mkdtempSync(join(tmpdir(), 'oe-a18-06-own-state-'));
  fixtureRoots.push(dir);
  writeFileSync(join(dir, 'counter.tsx'), child.code);
  writeFileSync(join(dir, 'root.js'), parentLeaf(parent.code));
  const imports = [
    `import { claimRecipe, insertRecipe } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
    `import { LifetimeScope } from ${JSON.stringify(LIFETIME_SCOPE_ENTRY)};`,
    `import { signal } from ${JSON.stringify(SIGNAL_ENTRY)};`,
    `import { runtimeProbe } from ${JSON.stringify(OBSERVABILITY_ENTRY)};`,
    `import { createRootRecipe, Root__ssr } from './root.js';`,
  ].join('\n');
  writeFileSync(
    join(dir, 'browser.ts'),
    `${imports}\n(globalThis as unknown as { __oeOwnState: unknown }).__oeOwnState = { claimRecipe, insertRecipe, ` +
      `LifetimeScope, signal, probe: runtimeProbe, createRootRecipe };\n`,
  );
  writeFileSync(join(dir, 'node.ts'), `${imports}\nexport { Root__ssr };\n`);
  const alias = { [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY };
  const browserBuilt = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias },
    build: {
      write: false,
      minify: false,
      lib: { entry: join(dir, 'browser.ts'), formats: ['iife'], name: '__oeOwnStateBundle' },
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
  };
  return {
    wire: nodeModule.Root__ssr({}, {}),
    browserBundle: firstChunk(browserBuilt),
  };
}

beforeAll(async () => {
  ownStateFixture = await buildOwnStateFixture();
}, 180_000);

afterAll(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The shared page setup for one row: bundle installed, helpers published. */
async function openPage(engine: Engine): Promise<{ browser: Browser; page: Page }> {
  const browser = await engine.launch();
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: ownStateFixture.browserBundle });
  await page.addScriptTag({ content: PAGE_HELPERS });
  return { browser, page };
}

for (const engine of engines()) {
  describe(`cross-module recipe child own state in real ${engine.name}`, () => {
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
      ({ browser, page } = await openPage(engine));
      console.log(`[A18-06-own-state] engine=${engine.name} version=${browser.version()} LOCAL`);
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('SSR bytes carry the child’s deterministic initial state', () => {
      // Emitted producers only: the child's own signal/computed/snapshot values
      // are evaluated on the server; the ref handle and the event channel render
      // nothing.
      // The wire carries text-boundary markers between slots; the slot VALUES
      // are what the child's own state produced.
      // codeql[js/incomplete-multi-character-sanitization] Test-only projection of compiler-owned SSR bytes for assertions; the result is never rendered as HTML.
      const text = ownStateFixture.wire.replace(/<!--[^>]*-->/g, '');
      expect(text).toContain('class="counter"');
      expect(text).toContain('2:4:P:p');
      expect(ownStateFixture.wire).toContain('class="parent-own"');
      expect(ownStateFixture.wire).not.toContain('onclick');
    });

    test('claim adopts the SSR bytes in place, opens the child subscriptions and does not re-run mount', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          interface Runtime extends BrowserApi {}
          const api = (globalThis as unknown as { __oeOwnState: Runtime }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const serverElements = [...host.querySelectorAll('*')];
          serverElements.forEach((element, index) => {
            (element as unknown as { __serverIndex: number }).__serverIndex = index;
          });
          const identityBefore = host.querySelector('b.own') as HTMLElement;
          const observer = test.observe(host);
          api.probe.snapshot(); // baseline is monotonic; capture deltas below
          const before = api.probe.snapshot();
          const label = api.signal('p');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimMutations = observer.take();
          const after = api.probe.snapshot();
          const identityKept =
            identityBefore !== null &&
            host.querySelector('b.own') === identityBefore &&
            serverElements.every(
              (element) =>
                (element as unknown as { __serverIndex?: number }).__serverIndex !== undefined,
            );
          const text = host.textContent;
          const counter = host.querySelector('section.counter') as HTMLElement;
          const bump = host.querySelector('button.bump') as HTMLButtonElement;
          bump.click();
          await test.flush();
          const afterClick = observer.take();
          const countText = host.querySelector('b.own')?.textContent;
          const field = host.querySelector('input.field') as HTMLInputElement;
          // The ref handle adopted the SERVER input: the child's own click
          // handler focused it (captured before disposal detaches the node).
          const focusWorked = document.activeElement === field;
          projection.dispose(true);
          await test.flush();
          const provisional = {
            claimMutations,
            subscriptionsOpened: after.subscriptions - before.subscriptions,
            identityKept,
            text,
            countText,
            afterClick,
            counterRemoved: counter.isConnected === false,
            fieldRemoved: field.isConnected === false,
            focusWorked,
          };
          observer.disconnect();
          return provisional;
        },
        { serverHtml: ownStateFixture.wire },
      )) as {
        claimMutations: string[];
        subscriptionsOpened: number;
        identityKept: boolean;
        text: string | null;
        countText: string | null | undefined;
        afterClick: string[];
        counterRemoved: boolean;
        fieldRemoved: boolean;
        focusWorked: boolean;
      };
      // Claim is an adoption, not a render: zero DOM mutations.
      expect(result.claimMutations).toEqual([]);
      expect(result.identityKept).toBe(true);
      // The child opens its subscriptions ONCE on the caller-owned scope: the
      // parent slot, the child's count/doubled/prop-dependent/snapshot slots.
      expect(result.subscriptionsOpened).toBeGreaterThanOrEqual(3);
      expect(result.text).toContain('2:4:P:p');
      // ONE click is ONE increment: claim installed exactly one listener and did
      // not replay the mount-only subscription work twice.
      expect(result.countText).toBe('3:6:P:p');
      expect(result.afterClick).toEqual(['characterData', 'characterData']);
      // The ref handle adopted the server input (the click focused it).
      expect(result.focusWorked).toBe(true);
      expect(result.counterRemoved).toBe(true);
      expect(result.fieldRemoved).toBe(true);
    });

    test('a child-state write renders only the child’s own slots', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          const api = (globalThis as unknown as { __oeOwnState: BrowserApi }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('p');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          observer.take();
          const parentSlot = host.querySelector('b.parent-own')!;
          const parentText = parentSlot.firstChild;
          const bump = host.querySelector('button.bump') as HTMLButtonElement;
          bump.click();
          await test.flush();
          const mutations = observer.take();
          const result = {
            mutations,
            ownText: host.querySelector('b.own')?.textContent,
            parentText: parentSlot.textContent,
            parentTextIdentityKept: parentSlot.firstChild === parentText,
          };
          projection.dispose(true);
          observer.disconnect();
          return result;
        },
        { serverHtml: ownStateFixture.wire },
      )) as {
        mutations: string[];
        ownText: string | null | undefined;
        parentText: string | null;
        parentTextIdentityKept: boolean;
      };
      // Only the child's own slots (count and its derivation) re-render. The
      // parent's own signal slot is untouched — no cross-module re-render.
      expect(result.mutations).toEqual(['characterData', 'characterData']);
      expect(result.ownText).toBe('3:6:P:p');
      expect(result.parentText).toBe('p');
      expect(result.parentTextIdentityKept).toBe(true);
    });

    test('a parent-prop write refreshes the child prop slot through the shipped channel', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          const api = (globalThis as unknown as { __oeOwnState: BrowserApi }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('p');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          observer.take();
          label.value = 'q';
          await test.flush();
          const mutations = observer.take();
          const result = {
            mutations,
            ownText: host.querySelector('b.own')?.textContent,
            parentText: host.querySelector('b.parent-own')?.textContent,
            fieldValue: (host.querySelector('input.field') as HTMLInputElement | null)?.value,
          };
          projection.dispose(true);
          observer.disconnect();
          return result;
        },
        { serverHtml: ownStateFixture.wire },
      )) as {
        mutations: string[];
        ownText: string | null | undefined;
        parentText: string | null | undefined;
        fieldValue: string | undefined;
      };
      // The parent slot and the child's `{props.label}` slot refresh; the child's
      // own state (`3:6:P`) and the setup snapshot ('P') do not re-run.
      expect(result.mutations).toEqual(['characterData', 'characterData']);
      expect(result.parentText).toBe('q');
      expect(result.ownText).toBe('2:4:P:q');
      expect(result.fieldValue).toBe('q');
    });

    test('dispose releases every child subscription and unprojects the region', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          const api = (globalThis as unknown as { __oeOwnState: BrowserApi }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const observer = test.observe(host);
          const label = api.signal('p');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
          const before = api.probe.snapshot();
          const projection = api.claimRecipe(scope, recipe, host);
          await test.flush();
          const claimed = api.probe.snapshot();
          observer.take();
          projection.dispose(true);
          await test.flush();
          const disposed = api.probe.snapshot();
          // The disposal itself removes the projection (a legitimate mutation);
          // drain it, then the leak probe writes the parent signal.
          observer.take();
          label.value = 'zzz';
          await test.flush();
          const afterWrite = observer.take();
          observer.disconnect();
          return {
            opened: claimed.subscriptions - before.subscriptions,
            released: disposed.unsubscribed - claimed.unsubscribed,
            remainingNodes: host.childNodes.length,
            afterWrite,
          };
        },
        { serverHtml: ownStateFixture.wire },
      )) as {
        opened: number;
        released: number;
        remainingNodes: number;
        afterWrite: string[];
      };
      expect(result.opened).toBeGreaterThanOrEqual(3);
      // Every subscription the claim opened is released by the parent's dispose.
      expect(result.released).toBe(result.opened);
      expect(result.remainingNodes).toBe(0);
      expect(result.afterWrite).toEqual([]);
    });

    test('two instances keep independent child state and dispose independently', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          const api = (globalThis as unknown as { __oeOwnState: BrowserApi }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="one"></div><div id="two"></div>';
          const one = document.getElementById('one') as HTMLElement;
          const two = document.getElementById('two') as HTMLElement;
          one.innerHTML = serverHtml;
          two.innerHTML = serverHtml;
          const labelOne = api.signal('p');
          const labelTwo = api.signal('p');
          const scopeOne = new api.LifetimeScope();
          const scopeTwo = new api.LifetimeScope();
          const recipeOne = api.createRootRecipe(scopeOne, {
            props: {},
            bindings: { label: labelOne },
          });
          const recipeTwo = api.createRootRecipe(scopeTwo, {
            props: {},
            bindings: { label: labelTwo },
          });
          const projectionOne = api.claimRecipe(scopeOne, recipeOne, one);
          const projectionTwo = api.claimRecipe(scopeTwo, recipeTwo, two);
          await test.flush();
          // Clicking instance one's child moves ONLY instance one's state.
          (one.querySelector('button.bump') as HTMLButtonElement).click();
          await test.flush();
          const oneAfterClick = one.querySelector('b.own')?.textContent;
          const twoAfterClick = two.querySelector('b.own')?.textContent;
          // Disposing one instance leaves the other live and reactive.
          projectionOne.dispose(true);
          await test.flush();
          (two.querySelector('button.bump') as HTMLButtonElement).click();
          await test.flush();
          const result = {
            oneAfterClick,
            twoAfterClick,
            oneRemoved: one.childNodes.length === 0,
            twoAfterSecondClick: two.querySelector('b.own')?.textContent,
            twoStillConnected: two.isConnected,
          };
          projectionTwo.dispose(true);
          return result;
        },
        { serverHtml: ownStateFixture.wire },
      )) as {
        oneAfterClick: string | null | undefined;
        twoAfterClick: string | null | undefined;
        oneRemoved: boolean;
        twoAfterSecondClick: string | null | undefined;
        twoStillConnected: boolean;
      };
      expect(result.oneAfterClick).toBe('3:6:P:p');
      expect(result.twoAfterClick).toBe('2:4:P:p');
      expect(result.oneRemoved).toBe(true);
      expect(result.twoAfterSecondClick).toBe('3:6:P:p');
      expect(result.twoStillConnected).toBe(true);
    });

    test('a corrupted child region fails closed without touching borrowed DOM', async () => {
      const result = (await page.evaluate(
        async ({ serverHtml }: { serverHtml: string }) => {
          const api = (globalThis as unknown as { __oeOwnState: BrowserApi }).__oeOwnState;
          const test = (globalThis as unknown as { __oeTest: PageTestHelpers }).__oeTest;
          document.body.innerHTML = '<div id="broken"></div>';
          const broken = document.getElementById('broken') as HTMLElement;
          broken.innerHTML = serverHtml.replace('<b class="own">', '<div class="own">');
          const before = broken.innerHTML;
          const observer = test.observe(broken);
          const label = api.signal('p');
          const scope = new api.LifetimeScope();
          const recipe = api.createRootRecipe(scope, { props: {}, bindings: { label } });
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
        { serverHtml: ownStateFixture.wire },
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
  });
}
