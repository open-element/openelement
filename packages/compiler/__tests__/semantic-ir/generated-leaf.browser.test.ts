/** Browser consumers of generated mount recipes, including their projection ownership. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import type { Recipe } from '../../../element/src/internal/compiled/runtime/recipe.ts';
import { engines } from './generated-leaf.claim.browser-testlib.ts';
import { generate } from './generated-leaf-testlib.ts';
import { buildGeneratedChunk, LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const mountSource = `import { signal, computed } from '@openelement/element';
function Counter(props) {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  return (
    <section data-count={count.value} data-doubled={doubled.value}>
      <p title={props.label}>{props.label}: {count.value} / {doubled.value}</p>
    </section>
  );
}

function Multi(props) {
  const label = signal('a');
  return <><h1>{label.value}</h1><p title={props.title}>text</p></>;
}

function Throwing(props) {
  const normal = signal(0);
  const throwing = signal(0);
  return <div title={props.label}>{normal.value}:{throwing.value}</div>;
}

function Empty(props) { return <></>; }
`;
const ownershipSource = `import { signal } from '@openelement/element';
function Counter(props) {
  return <p>{props.n}</p>;
}
function Frame(props) {
  return <div>{props.children}{props.children}</div>;
}
function App() {
  const total = signal(1);
  return <Frame><Counter n={total.value} /></Frame>;
}
function List() {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item}</li>)}</ul>;
}`;

type Factory = (owner: LifetimeScope, host: object) => Recipe<object>;
type LeafRuntime = typeof import('../../../element/src/internal/compiled/leaf-runtime.ts');

interface LeafFixture extends Pick<LeafRuntime, 'computed' | 'insertRecipe' | 'signal'> {
  readonly LifetimeScope: typeof LifetimeScope;
  readonly runtimeProbe: typeof import('../../../element/src/internal/compiled/runtime/observability.ts').runtimeProbe;
  readonly createCounterRecipe: Factory;
  readonly createMultiRecipe: Factory;
  readonly createEmptyRecipe: Factory;
  readonly createThrowingRecipe: Factory;
  readonly createAppRecipe: Factory;
  readonly createFrameRecipe: Factory;
  readonly createListRecipe: Factory;
  readonly childrenProjections: ReturnType<LeafRuntime['insertRecipe']>[];
}

interface LeafWindow {
  readonly __oeLeaf: LeafFixture;
}

function generatedSource(source: string): string {
  const generated = generate(source);
  expect(generated.diagnostics, 'recipe generation').toEqual([]);
  if (generated.module === null) throw new Error('the fixture did not emit a recipe module');
  return generated.module;
}

let bundle: string;
beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-leaf-mount-'));
  try {
    writeFileSync(join(dir, 'mount.js'), generatedSource(mountSource));
    // Capture the two generated handles so the browser can dispose one site independently.
    const ownership = generatedSource(ownershipSource).replace(
      /const (__oe_childrenProjection\d+) = (insertRecipe\([^;]*\));/gu,
      'const $1 = $2; childrenProjections.push($1);',
    );
    writeFileSync(
      join(dir, 'ownership.js'),
      ownership + '\nexport const childrenProjections = [];\n',
    );
    const compiledRuntime = join(REPO_ROOT, 'packages/element/src/internal/compiled');
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      [
        `export { computed, insertRecipe, signal } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
        `export { LifetimeScope } from ${JSON.stringify(join(compiledRuntime, 'lifetime-scope.ts'))};`,
        `export { runtimeProbe } from ${JSON.stringify(join(compiledRuntime, 'runtime/observability.ts'))};`,
        "export { createCounterRecipe, createEmptyRecipe, createMultiRecipe, createThrowingRecipe } from './mount.js';",
        "export { createAppRecipe, createFrameRecipe, createListRecipe, childrenProjections } from './ownership.js';",
      ].join('\n'),
    );
    bundle = (await buildGeneratedChunk(dir, entry, '__oeLeaf')).code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);

for (const engine of engines()) {
  describe(`generated leaf mount and ownership in ${engine.name}`, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.launch();
      console.log(`[leaf-mount] engine=${engine.name} version=${browser.version()}`);
    }, 180_000);
    afterAll(() => browser?.close());

    async function withPage<Result>(run: (page: Page) => Promise<Result>): Promise<Result> {
      const page = await browser.newPage();
      try {
        await page.setContent('<!doctype html><div id="host"></div>');
        await page.addScriptTag({ content: bundle });
        return await run(page);
      } finally {
        await page.close();
      }
    }

    test('single root: mount, signal+computed update, props refresh, default dispose keeps DOM', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const host = document.getElementById('host')!;
          const count = runtime.signal(0);
          const doubled = runtime.computed(() => count.value * 2);
          const propsChanged = runtime.signal(0);
          const props = { label: 'ready' };
          const recipe = runtime.createCounterRecipe(owner, {
            props,
            bindings: { count, doubled },
            propsChanged,
          });
          const projection = runtime.insertRecipe(owner, recipe, host);
          const snapshot = () => ({
            count: host.firstElementChild?.getAttribute('data-count'),
            doubled: host.firstElementChild?.getAttribute('data-doubled'),
            text: host.textContent,
          });
          const mounted = snapshot();
          const tags = [...host.querySelectorAll('*')].map((element) => element.localName);
          count.value = 5;
          props.label = 'next';
          propsChanged.value += 1;
          const updated = snapshot();
          projection.dispose();
          return { mounted, tags, updated, kept: host.childNodes.length };
        }),
      );
      expect(result.mounted).toEqual({ count: '0', doubled: '0', text: 'ready: 0 / 0' });
      expect(result.tags).toEqual(['section', 'p']);
      expect(result.updated).toEqual({ count: '5', doubled: '10', text: 'next: 5 / 10' });
      expect(result.kept).toBe(1);
      expect(browser.version().length).toBeGreaterThan(0);
    });

    test('direct mount returns detached roots and insertion owns removal', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const scope = new runtime.LifetimeScope();
          const host = document.getElementById('host')!;
          const count = runtime.signal(1);
          const hostValues = {
            props: { label: 'x' },
            bindings: { count, doubled: runtime.computed(() => count.value) },
          };
          let missingPropsChannel = '';
          try {
            runtime.createCounterRecipe(scope, hostValues);
          } catch (error) {
            missingPropsChannel = (error as Error).message;
          }
          const recipe = runtime.createCounterRecipe(scope, {
            ...hostValues,
            propsChanged: runtime.signal(0),
          });
          const directOwner = new runtime.LifetimeScope();
          const observer = new MutationObserver(() => {});
          observer.observe(document.body, { childList: true, subtree: true });
          let directMount: { detachedRoots: number; writes: number };
          try {
            const roots = recipe.mount(directOwner, {});
            directMount = {
              detachedRoots: roots.filter((node) => node.parentNode === null).length,
              writes: observer.takeRecords().length,
            };
          } finally {
            observer.disconnect();
            directOwner.dispose();
          }
          const projection = runtime.insertRecipe(scope, recipe, host);
          const mounted = host.childNodes.length;
          projection.dispose(true);
          return { missingPropsChannel, directMount, mounted, detached: host.childNodes.length };
        }),
      );
      expect(result.missingPropsChannel).toContain('OEIR_LEAF_MISSING_VALUE: propsChanged');
      expect(result.directMount).toEqual({ detachedRoots: 1, writes: 0 });
      expect(result.mounted).toBe(1);
      expect(result.detached).toBe(0);
    });

    test('multi-root / fragment output mounts both roots in authored order', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const host = document.getElementById('host')!;
          const recipe = runtime.createMultiRecipe(owner, {
            props: { title: 'x' },
            bindings: { label: runtime.signal('a') },
            propsChanged: runtime.signal(0),
          });
          const projection = runtime.insertRecipe(owner, recipe, host);
          const tags = [...host.querySelectorAll('*')].map((element) => element.localName);
          const text = host.textContent;
          projection.dispose(true);
          return { tags, text, detached: host.childNodes.length };
        }),
      );
      expect(result).toEqual({ tags: ['h1', 'p'], text: 'atext', detached: 0 });
    });

    test('empty output mounts no nodes and disposes cleanly', async () => {
      const mounted = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const host = document.getElementById('host')!;
          const recipe = runtime.createEmptyRecipe(owner, { props: {}, bindings: {} });
          const projection = runtime.insertRecipe(owner, recipe, host);
          const count = host.childNodes.length;
          projection.dispose(true);
          return count;
        }),
      );
      expect(mounted).toBe(0);
    });

    test('a throwing cleanup does not block the remaining cleanup or region removal', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const host = document.getElementById('host')!;
          let normalUnsubscribed = false;
          const normal = {
            value: 0,
            subscribe() {
              return () => {
                normalUnsubscribed = true;
              };
            },
          };
          const throwing = {
            value: 0,
            subscribe() {
              return () => {
                throw new Error('OEIR_TEST_THROWING_CLEANUP');
              };
            },
          };
          const recipe = runtime.createThrowingRecipe(owner, {
            props: { label: 'x' },
            bindings: { normal, throwing },
            propsChanged: runtime.signal(0),
          });
          const projection = runtime.insertRecipe(owner, recipe, host);
          let message: string | null = null;
          try {
            projection.dispose(true);
          } catch (error) {
            message = String((error as Error).message);
          }
          return { message, normalUnsubscribed, detached: host.childNodes.length };
        }),
      );
      expect(result.message).toContain('OEIR_TEST_THROWING_CLEANUP');
      expect(result.normalUnsubscribed).toBe(true);
      expect(result.detached).toBe(0);
    });

    test('disposing one generated children site leaves its sibling live', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const children = runtime.childrenProjections;
          const owner = new runtime.LifetimeScope();
          const total = runtime.signal(1);
          runtime.runtimeProbe.reset();
          const app = runtime.insertRecipe(
            owner,
            runtime.createAppRecipe(owner, { props: {}, bindings: { total } }),
            document.body,
          );
          const [first, second] = [...document.querySelectorAll('p')];
          const [one, two] = children;
          const independent = one !== two && one!.nodes[0] === first && two!.nodes[0] === second;
          total.value = 2;
          const initial = document.body.textContent;
          one!.dispose(true);
          total.value = 3;
          const live = document.querySelector('p') === second && !first!.isConnected;
          const siblingText = second!.textContent;
          two!.dispose(false);
          total.value = 4;
          const kept = second!.isConnected && second!.textContent === '3';
          const probe = runtime.runtimeProbe.snapshot();
          app.dispose(true);
          return { independent, initial, live, siblingText, kept, released: probe.unsubscribed };
        }),
      );
      expect(result).toEqual({
        independent: true,
        initial: '22',
        live: true,
        siblingText: '3',
        kept: true,
        released: 2,
      });
    });

    test('unrelated and disposed owners fail before projecting; missing children rolls mount back', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const dead = owner.child();
          dead.dispose();
          const definition = new runtime.LifetimeScope();
          const items = runtime.signal(['A']);
          const list = runtime.createListRecipe(definition, { props: {}, bindings: { items } });
          const fail = (run: () => unknown) => {
            try {
              run();
            } catch (error) {
              const failure = error as Error & { code?: string };
              return failure.code ?? failure.message.split(':')[0];
            }
          };
          const host = document.createElement('main');
          runtime.runtimeProbe.reset();
          const failures = [
            fail(() => runtime.insertRecipe(owner, list, host)),
            fail(() => runtime.insertRecipe(dead, list, host)),
          ];
          definition.dispose();
          failures.push(fail(() => runtime.insertRecipe(definition, list, host)));
          const beforeMount = runtime.runtimeProbe.snapshot();
          const missing = fail(() =>
            runtime.insertRecipe(owner, runtime.createFrameRecipe(owner, { props: {} }), host),
          );
          return {
            failures,
            beforeMount,
            missing,
            afterMount: runtime.runtimeProbe.snapshot(),
            empty: !host.hasChildNodes(),
          };
        }),
      );
      expect(result.failures).toEqual([
        'OE_KERNEL_ROOT_NOT_OWNED',
        'OE_KERNEL_DISPOSED',
        'OE_KERNEL_DISPOSED',
      ]);
      expect(result.beforeMount).toMatchObject({
        projections: 0,
        regions: 0,
        owners: 0,
        subscriptions: 0,
        lineageRejected: 3,
      });
      expect(result.missing).toBe('OEIR_LEAF_MISSING_CHILDREN');
      expect(result.afterMount).toMatchObject({ projections: 0, nodes: 0, subscriptions: 0 });
      expect(result.empty).toBe(true);
    });

    test('unkeyed mount updates by position and preserves the retained rows', async () => {
      const result = await withPage((page) =>
        page.evaluate(() => {
          const { __oeLeaf: runtime } = window as unknown as LeafWindow;
          const owner = new runtime.LifetimeScope();
          const items = runtime.signal(['A', 'B']);
          const host = document.createElement('main');
          const projection = runtime.insertRecipe(
            owner,
            runtime.createListRecipe(owner, { props: {}, bindings: { items } }),
            host,
          );
          const rows = () => [...host.querySelectorAll('li')];
          const before = rows();
          items.value = ['B', 'A', 'C'];
          const grown = rows();
          const labels = grown.map((row) => row.textContent);
          items.value = ['C'];
          const shrunk = rows();
          projection.dispose(true);
          return {
            labels,
            positions: grown.map((row) => before.indexOf(row)),
            shrunk: shrunk.map((row) => [before.indexOf(row), row.textContent]),
            detached: !host.hasChildNodes(),
          };
        }),
      );
      expect(result).toEqual({
        labels: ['B', 'A', 'C'],
        positions: [0, 1, -1],
        shrunk: [[0, 'C']],
        detached: true,
      });
    });
  });
}
