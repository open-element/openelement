/**
 * M08 text boundary — real Chromium parse → claim → update vertical.
 *
 * The server string is the generated `__ssr` output (Node side, real runtime
 * modules), the browser parser owns the nodes, and the generated claim adopts
 * exactly those nodes. LOCAL Chromium only: this is not M13 and not a browser
 * qualification. It is the slice's proof that adjacent and empty text slots
 * claim with zero equal-seed mutations, keep per-slot identity, lazily insert
 * on empty→non-empty, retain the node on non-empty→empty, update independently,
 * and clean up on `dispose(true)`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import { signal } from '../../../element/src/internal/signal/framework.ts';
import {
  SETUPSUITE_TIMEOUT,
  page,
  prepare,
  setupSuite,
  ssr,
  teardownSuite,
} from './generated-leaf.text-boundary-testlib.ts';
import type { PairSnapshot } from './generated-leaf.text-boundary-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 text boundary — Chromium parse and claim', () => {
  test('adjacent slots: equal seed is zero-mutation, per-slot update, identity and dispose', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'Adjacent')({ a: '1', b: '2' }, { bindings: {} });
    const result = (await page.evaluate(async (serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const parsed = host.firstChild as Element;
      const p = parsed as Element;

      const props = { a: '1', b: '2' };
      const propsChanged = runtime.signal(0);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createAdjacentRecipe!(scope, {
        props,
        bindings: {},
        propsChanged,
      });

      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });

      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const claimMutations = mutations.length;

      const before = [...p.childNodes];
      const startA = before[0]!;
      const textA = before[1] as Text;
      const endA = before[2]!;
      const staticText = before[3]!;
      const startB = before[4]!;
      const textB = before[5] as Text;
      const endB = before[6]!;
      const sameStart = before[0] === startA && before[2] === endA;
      const sameEnd = before[4] === startB && before[6] === endB;
      const nodes = before.map((node) =>
        node.nodeType === 8 ? `C:${node.nodeValue ?? ''}` : `T:${node.nodeValue ?? ''}`,
      );

      props.a = '9';
      propsChanged.value += 1;
      await Promise.resolve();
      await Promise.resolve();
      for (const record of observer.takeRecords()) mutations.push(record.type);

      const textAAfter = textA.nodeValue;
      const textBAfter = textB.nodeValue;
      const textBNodeSame = p.childNodes[5] === textB;
      const startSameAfterUpdate = p.childNodes[0] === startA;
      const endSameAfterUpdate = p.childNodes[6] === endB;
      const staticTextAfter = staticText.nodeValue;

      observer.disconnect();
      projection?.dispose(false);
      const afterDefaultDispose = host.childNodes.length;
      const scope2 = new runtime.LifetimeScope();
      const recipe2 = factories.createAdjacentRecipe!(scope2, {
        props,
        bindings: {},
        propsChanged: runtime.signal(0),
      });
      const second = runtime.claimRecipe(scope2, recipe2, host);
      second.dispose(true);
      const afterDetachDispose = host.childNodes.length;

      return {
        claimError,
        claimMutations,
        nodes,
        sameRoot: projection !== undefined && projection.nodes[0] === parsed,
        sameStart,
        sameEnd,
        textA: textAAfter,
        textB: textBAfter,
        staticText: staticTextAfter,
        updateMutations: mutations.slice(claimMutations),
        textBNodeSame,
        startSameAfterUpdate,
        endSameAfterUpdate,
        afterDefaultDispose,
        afterDetachDispose,
      };
    }, html)) as PairSnapshot;

    expect(result.claimError).toBeNull();
    expect(result.claimMutations).toBe(0);
    expect(result.nodes).toEqual([
      'C:oe:t:0',
      'T:1',
      'C:oe:/t:0',
      'T:: ',
      'C:oe:t:1',
      'T:2',
      'C:oe:/t:1',
    ]);
    expect(result.sameRoot).toBe(true);
    expect(result.sameStart).toBe(true);
    expect(result.sameEnd).toBe(true);
    expect(result.textA).toBe('9');
    expect(result.textB).toBe('2');
    expect(result.staticText).toBe(': ');
    expect(result.updateMutations).toEqual(['characterData']);
    expect(result.textBNodeSame).toBe(true);
    expect(result.startSameAfterUpdate).toBe(true);
    expect(result.endSameAfterUpdate).toBe(true);
    expect(result.afterDefaultDispose).toBe(1);
    expect(result.afterDetachDispose).toBe(0);
    await page.close();
  });
  test('empty slot: claim creates no node, update inserts one, empty keeps it, reuse stays one', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('') } });
    const result = (await page.evaluate(async (serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const parsed = host.firstChild as Element;
      const p = parsed;

      const props = {};
      const propsChanged = runtime.signal(0);
      const value = runtime.signal('');
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createEmptyRecipe!(scope, {
        props,
        bindings: { value },
        propsChanged,
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const claimMutations = mutations.length;
      const start = p.childNodes[0]!;
      const end = p.childNodes[1]!;
      const beforeNodes = [...p.childNodes];

      value.value = 'hello';
      await Promise.resolve();
      await Promise.resolve();
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const inserted = p.childNodes[1] as Text;
      const afterInsert = {
        nodes: p.childNodes.length,
        startSame: p.childNodes[0] === start,
        endSame: p.childNodes[2] === end,
        text: inserted.nodeValue,
        insertMutations: mutations.slice(claimMutations),
      };
      const afterInsertCount = mutations.length;

      value.value = '';
      await Promise.resolve();
      await Promise.resolve();
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const afterEmpty = {
        nodes: p.childNodes.length,
        text: inserted.nodeValue,
        sameNode: p.childNodes[1] === inserted,
        mutations: mutations.slice(afterInsertCount),
      };
      const afterEmptyCount = mutations.length;

      value.value = 'again';
      await Promise.resolve();
      await Promise.resolve();
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const afterReuse = {
        nodes: p.childNodes.length,
        text: inserted.nodeValue,
        sameNode: p.childNodes[1] === inserted,
        mutations: mutations.slice(afterEmptyCount),
      };

      observer.disconnect();
      projection?.dispose(false);
      const afterDefaultDispose = host.childNodes.length;
      return {
        claimError,
        claimMutations,
        beforeNodes: beforeNodes.map((node) =>
          node.nodeType === 8 ? `C:${node.nodeValue ?? ''}` : `T:${node.nodeValue ?? ''}`,
        ),
        sameRoot: projection !== undefined && projection.nodes[0] === parsed,
        afterInsert,
        afterEmpty,
        afterReuse,
        afterDefaultDispose,
      };
    }, html)) as {
      claimError: string | null;
      claimMutations: number;
      beforeNodes: string[];
      sameRoot: boolean;
      afterInsert: {
        nodes: number;
        startSame: boolean;
        endSame: boolean;
        text: string;
        insertMutations: string[];
      };
      afterEmpty: { nodes: number; text: string; sameNode: boolean; mutations: string[] };
      afterReuse: { nodes: number; text: string; sameNode: boolean; mutations: string[] };
      afterDefaultDispose: number;
    };

    expect(result.claimError).toBeNull();
    expect(result.claimMutations).toBe(0);
    expect(result.beforeNodes).toEqual(['C:oe:t:0', 'C:oe:/t:0']);
    expect(result.sameRoot).toBe(true);
    expect(result.afterInsert).toMatchObject({
      nodes: 3,
      startSame: true,
      endSame: true,
      text: 'hello',
      insertMutations: ['childList'],
    });
    expect(result.afterEmpty).toMatchObject({
      nodes: 3,
      text: '',
      sameNode: true,
      mutations: ['characterData'],
    });
    expect(result.afterReuse).toMatchObject({
      nodes: 3,
      text: 'again',
      sameNode: true,
      mutations: ['characterData'],
    });
    expect(result.afterDefaultDispose).toBe(1);
    await page.close();
  });
  test('root slot: lazy text gets its own cleanup and dispose(true) leaves nothing', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'RootText')({}, { bindings: { value: signal('') } });
    expect(html).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const result = (await page.evaluate(async (serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const props = {};
      const propsChanged = runtime.signal(0);
      const value = runtime.signal('');
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createRootTextRecipe!(scope, {
        props,
        bindings: { value },
        propsChanged,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      const adoptedAtClaim = projection?.nodes.length ?? -1;
      value.value = 'x';
      await Promise.resolve();
      await Promise.resolve();
      const afterInsert = {
        hostNodes: host.childNodes.length,
        text: host.childNodes[1]?.nodeValue ?? null,
      };
      projection?.dispose(true);
      return {
        claimError,
        adoptedAtClaim,
        afterInsert,
        afterDefaultDispose: -1,
        afterDetachDispose: host.childNodes.length,
      };
    }, html)) as {
      claimError: string | null;
      adoptedAtClaim: number;
      afterInsert: { hostNodes: number; text: string | null };
      afterDefaultDispose: number;
      afterDetachDispose: number;
    };

    expect(result.claimError).toBeNull();
    expect(result.adoptedAtClaim).toBe(2);
    expect(result.afterInsert).toEqual({ hostNodes: 3, text: 'x' });
    expect(result.afterDetachDispose).toBe(0);
    await page.close();
  });
  test('dispose(false) keeps a lazily created text and a second claim re-adopts it with zero mutation', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'RootText')({}, { bindings: { value: signal('') } });
    expect(html).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const result = (await page.evaluate(async (serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;

      const firstValue = runtime.signal('');
      const scope1 = new runtime.LifetimeScope();
      const first = runtime.claimRecipe(
        scope1,
        factories.createRootTextRecipe!(scope1, {
          props: {},
          bindings: { value: firstValue },
          propsChanged: runtime.signal(0),
        }),
        host,
      );
      const start = host.childNodes[0]!;
      const end = host.childNodes[1]!;
      firstValue.value = 'x';
      await Promise.resolve();
      await Promise.resolve();
      const text = host.childNodes[1] as Text;
      const afterInsert = { nodes: host.childNodes.length, text: text.nodeValue };

      first.dispose(false);
      const afterDefaultDispose = {
        nodes: host.childNodes.length,
        startSame: host.childNodes[0] === start,
        textSame: host.childNodes[1] === text,
        endSame: host.childNodes[2] === end,
      };

      const observer = new MutationObserver(() => {});
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      firstValue.value = 'y';
      await Promise.resolve();
      await Promise.resolve();
      const afterOldSignalRecords = observer.takeRecords();
      const afterOldSignal = { text: text.nodeValue, mutations: afterOldSignalRecords.length };
      observer.disconnect();

      const secondValue = runtime.signal('x');
      const scope2 = new runtime.LifetimeScope();
      const reclaimMutations: string[] = [];
      const reclaimObserver = new MutationObserver((records) => {
        for (const record of records) reclaimMutations.push(record.type);
      });
      reclaimObserver.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      const second = runtime.claimRecipe(
        scope2,
        factories.createRootTextRecipe!(scope2, {
          props: {},
          bindings: { value: secondValue },
          propsChanged: runtime.signal(0),
        }),
        host,
      );
      for (const record of reclaimObserver.takeRecords()) reclaimMutations.push(record.type);
      reclaimObserver.disconnect();
      const afterReclaim = {
        adopted: second.nodes.length,
        startSame: second.nodes[0] === start,
        textSame: second.nodes[1] === text,
        endSame: second.nodes[2] === end,
        text: text.nodeValue,
        mutations: reclaimMutations,
      };
      second.dispose(true);
      return {
        afterInsert,
        afterDefaultDispose,
        afterOldSignal,
        afterReclaim,
        afterDetachDispose: host.childNodes.length,
      };
    }, html)) as {
      afterInsert: { nodes: number; text: string | null };
      afterDefaultDispose: {
        nodes: number;
        startSame: boolean;
        textSame: boolean;
        endSame: boolean;
      };
      afterOldSignal: { text: string | null; mutations: number };
      afterReclaim: {
        adopted: number;
        startSame: boolean;
        textSame: boolean;
        endSame: boolean;
        text: string | null;
        mutations: string[];
      };
      afterDetachDispose: number;
    };

    expect(result.afterInsert).toEqual({ nodes: 3, text: 'x' });
    expect(result.afterDefaultDispose).toEqual({
      nodes: 3,
      startSame: true,
      textSame: true,
      endSame: true,
    });
    expect(result.afterOldSignal).toEqual({ text: 'x', mutations: 0 });
    expect(result.afterReclaim).toEqual({
      adopted: 3,
      startSame: true,
      textSame: true,
      endSame: true,
      text: 'x',
      mutations: [],
    });
    expect(result.afterDetachDispose).toBe(0);
    await page.close();
  });
});
