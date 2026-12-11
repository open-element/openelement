/**
 * Run an imported recipe with its own signal, computed, snapshot and ref in a
 * real generated island. Check per-projection state and renewals, the separate
 * parent prop dependency, disposal and claim rollback across the browser matrix.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser, type Page } from 'playwright';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { engines } from './generated-leaf.claim.browser-testlib.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import {
  LIFETIME_SCOPE_ENTRY,
  SIGNAL_ENTRY,
  buildRecipeArtifacts,
  openRecipePage,
  parentLeaf,
  type PageTestHelpers,
  type RecipeBrowserApi,
  type SsrProducer,
} from './testlib/cross-module-browser.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const LIGHT_SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true, properties: { label: { default: '' } } });
`;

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

interface BrowserApi extends RecipeBrowserApi {
  readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
  readonly probe: {
    snapshot(): {
      readonly subscriptions: number;
      readonly unsubscribed: number;
    };
  };
}

const fixtureRoots: string[] = [];
let ownStateFixture: OwnStateFixture;

interface OwnStateFixture {
  /** SSR bytes of the parent island (child initial state included). */
  readonly wire: string;
  readonly browserBundle: string;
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
  const { nodeModule, browserBundle } = await buildRecipeArtifacts<{
    Root__ssr: SsrProducer;
  }>(dir, '__oeOwnStateBundle');
  return {
    wire: nodeModule.Root__ssr({}, {}),
    browserBundle,
  };
}

beforeAll(async () => {
  ownStateFixture = await buildOwnStateFixture();
}, 180_000);

afterAll(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

for (const engine of engines()) {
  describe(`cross-module recipe child own state in real ${engine.name}`, () => {
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
      browser = await engine.launch();
      page = await openRecipePage(browser, ownStateFixture.browserBundle);
      console.log(`[A18-06-own-state] engine=${engine.name} version=${browser.version()} LOCAL`);
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('SSR bytes carry the child’s deterministic initial state', async () => {
      // Emitted producers only: the child's own signal/computed/snapshot values
      // are evaluated on the server; the ref handle and the event channel render
      // nothing.
      const text = await page.evaluate((html) => {
        const template = document.createElement('template');
        template.innerHTML = html;
        return template.content.querySelector('.counter b.own')?.textContent;
      }, ownStateFixture.wire);
      expect(ownStateFixture.wire).toContain('class="counter"');
      expect(text).toBe('2:4:P:p');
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
