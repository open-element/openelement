import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Browser } from 'playwright';
import {
  buildRuntimeBundle,
  engines,
  generatedModule,
  harnessModule,
} from './generated-leaf.browser-testlib.ts';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';

const authored = `import { signal } from '@openelement/element';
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
const compiled = generatedModule(authored);
const withChildrenHandles = harnessModule(compiled, { exposeChildrenProjections: true });

interface Owner {
  child(): Owner;
  dispose(detach?: boolean): void;
}

interface TestWindow {
  __oeRuntime: Omit<RuntimePage, 'LifetimeScope' | 'runtimeProbe'> & {
    LifetimeScope: new () => Owner;
    runtimeProbe: { reset(): void; snapshot(): Record<string, number> };
  };
  __oeModule: PageModule;
  __oeChildrenProjections: ReturnType<RuntimePage['insertRecipe']>[];
}

for (const engine of engines()) {
  describe(`generated mount ownership in ${engine.name}`, () => {
    let browser: Browser;
    let bundle: string;
    beforeAll(async () => {
      bundle = await buildRuntimeBundle();
      browser = await engine.launch();
    }, 120_000);
    afterAll(() => browser?.close());

    async function newPage() {
      const page = await browser.newPage();
      await page.addScriptTag({ content: bundle });
      await page.addScriptTag({ content: withChildrenHandles });
      return page;
    }

    test('disposing one generated children site leaves its sibling live', async () => {
      const page = await newPage();
      try {
        const result = await page.evaluate(() => {
          const {
            __oeRuntime: runtime,
            __oeModule: recipes,
            __oeChildrenProjections: children,
          } = window as unknown as TestWindow;
          const owner = new runtime.LifetimeScope();
          const total = runtime.signal(1);
          runtime.runtimeProbe.reset();
          const app = runtime.insertRecipe(
            owner,
            recipes.createAppRecipe!(owner, { props: {}, bindings: { total } }),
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
        });
        expect(result).toEqual({
          independent: true,
          initial: '22',
          live: true,
          siblingText: '3',
          kept: true,
          released: 2,
        });
      } finally {
        await page.close();
      }
    });

    test('unrelated and disposed owners fail before projecting; missing children rolls mount back', async () => {
      const page = await newPage();
      try {
        const result = await page.evaluate(() => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as TestWindow;
          const owner = new runtime.LifetimeScope();
          const dead = owner.child();
          dead.dispose();
          const definition = new runtime.LifetimeScope();
          const items = runtime.signal(['A']);
          const list = recipes.createListRecipe!(definition, { props: {}, bindings: { items } });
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
            runtime.insertRecipe(owner, recipes.createFrameRecipe!(owner, { props: {} }), host),
          );
          return {
            failures,
            beforeMount,
            missing,
            afterMount: runtime.runtimeProbe.snapshot(),
            empty: !host.hasChildNodes(),
          };
        });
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
      } finally {
        await page.close();
      }
    });

    test('unkeyed mount updates by position and preserves the retained rows', async () => {
      const page = await newPage();
      try {
        const result = await page.evaluate(() => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as TestWindow;
          const owner = new runtime.LifetimeScope();
          const items = runtime.signal(['A', 'B']);
          const host = document.createElement('main');
          const projection = runtime.insertRecipe(
            owner,
            recipes.createListRecipe!(owner, { props: {}, bindings: { items } }),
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
        });
        expect(result).toEqual({
          labels: ['B', 'A', 'C'],
          positions: [0, 1, -1],
          shrunk: [[0, 'C']],
          detached: true,
        });
      } finally {
        await page.close();
      }
    });
  });
}
