/**
 * Confirm adjacent and empty dynamic text slots survive HTML parsing, claim
 * and subsequent updates as individually owned values.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import { signal } from '../../../element/src/internal/signal/preact-engine.ts';
import {
  SETUPSUITE_TIMEOUT,
  prepare,
  setupSuite,
  ssr,
  teardownSuite,
} from './generated-leaf.text-boundary-testlib.ts';
import { describeLazyAndCursorCases } from './generated-leaf.text-boundary.lazy-and-cursor-cases.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 text boundary — Chromium parse and claim', () => {
  test('adjacent slots: equal seed is zero-mutation, per-slot update, identity and dispose', async () => {
    const { generated, browser } = await prepare();
    const html = ssr(generated.loaded, 'Adjacent')({ a: '1', b: '2' }, { bindings: {} });
    const result = await browser.evaluate(
      async ({ runtime, factories, parse, observe }, serverHtml) => {
        const host = parse(serverHtml);
        const p = host.firstChild as Element;
        const before = [...p.childNodes];

        const props = { a: '1', b: '2' };
        const propsChanged = runtime.signal(0);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createAdjacentRecipe!(scope, {
          props,
          bindings: {},
          propsChanged,
        });

        const observer = observe(host);

        const projection = runtime.claimRecipe(scope, recipe, host);
        const claimMutations = observer.take().length;

        const startA = before[0]!;
        const textA = before[1] as Text;
        const endA = before[2]!;
        const staticText = before[3]!;
        const startB = before[4]!;
        const textB = before[5] as Text;
        const endB = before[6]!;
        const sameStart = p.childNodes[0] === startA && p.childNodes[2] === endA;
        const sameEnd = p.childNodes[4] === startB && p.childNodes[6] === endB;
        const nodes = before.map((node) =>
          node.nodeType === 8 ? `C:${node.nodeValue ?? ''}` : `T:${node.nodeValue ?? ''}`,
        );

        props.a = '9';
        propsChanged.value += 1;
        await Promise.resolve();
        await Promise.resolve();
        const updateMutations = observer.take();

        const textAAfter = textA.nodeValue;
        const textBAfter = textB.nodeValue;
        const textBNodeSame = p.childNodes[5] === textB;
        const startSameAfterUpdate = p.childNodes[0] === startA;
        const endSameAfterUpdate = p.childNodes[6] === endB;
        const staticTextAfter = staticText.nodeValue;

        observer.disconnect();
        projection.dispose(false);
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
          claimMutations,
          nodes,
          sameRoot: projection.nodes[0] === p,
          sameStart,
          sameEnd,
          textA: textAAfter,
          textB: textBAfter,
          staticText: staticTextAfter,
          updateMutations,
          textBNodeSame,
          startSameAfterUpdate,
          endSameAfterUpdate,
          afterDefaultDispose,
          afterDetachDispose,
        };
      },
      html,
    );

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
  });
  test('empty slot: claim creates no node, update inserts one, empty keeps it, reuse stays one', async () => {
    const { generated, browser } = await prepare();
    const html = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('') } });
    const result = await browser.evaluate(
      async ({ runtime, factories, parse, observe }, serverHtml) => {
        const host = parse(serverHtml);
        const p = host.firstChild as Element;

        const props = {};
        const propsChanged = runtime.signal(0);
        const value = runtime.signal('');
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createEmptyRecipe!(scope, {
          props,
          bindings: { value },
          propsChanged,
        });
        const observer = observe(host);
        const projection = runtime.claimRecipe(scope, recipe, host);
        const claimMutations = observer.take().length;
        const start = p.childNodes[0]!;
        const end = p.childNodes[1]!;
        const beforeNodes = [...p.childNodes];

        value.value = 'hello';
        await Promise.resolve();
        await Promise.resolve();
        const insertMutations = observer.take();
        const inserted = p.childNodes[1] as Text;
        const afterInsert = {
          nodes: p.childNodes.length,
          startSame: p.childNodes[0] === start,
          endSame: p.childNodes[2] === end,
          text: inserted.nodeValue,
          insertMutations,
        };

        value.value = '';
        await Promise.resolve();
        await Promise.resolve();
        const afterEmpty = {
          nodes: p.childNodes.length,
          text: inserted.nodeValue,
          sameNode: p.childNodes[1] === inserted,
          mutations: observer.take(),
        };

        value.value = 'again';
        await Promise.resolve();
        await Promise.resolve();
        const afterReuse = {
          nodes: p.childNodes.length,
          text: inserted.nodeValue,
          sameNode: p.childNodes[1] === inserted,
          mutations: observer.take(),
        };

        observer.disconnect();
        projection.dispose(false);
        const afterDefaultDispose = host.childNodes.length;
        return {
          claimMutations,
          beforeNodes: beforeNodes.map((node) =>
            node.nodeType === 8 ? `C:${node.nodeValue ?? ''}` : `T:${node.nodeValue ?? ''}`,
          ),
          sameRoot: projection.nodes[0] === p,
          afterInsert,
          afterEmpty,
          afterReuse,
          afterDefaultDispose,
        };
      },
      html,
    );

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
  });
  test('root slot: lazy text gets its own cleanup and dispose(true) leaves nothing', async () => {
    const { generated, browser } = await prepare();
    const html = ssr(generated.loaded, 'RootText')({}, { bindings: { value: signal('') } });
    expect(html).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const result = await browser.evaluate(async ({ runtime, factories, parse }, serverHtml) => {
      const host = parse(serverHtml);
      const props = {};
      const propsChanged = runtime.signal(0);
      const value = runtime.signal('');
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createRootTextRecipe!(scope, {
        props,
        bindings: { value },
        propsChanged,
      });
      const projection = runtime.claimRecipe(scope, recipe, host);
      const adoptedAtClaim = projection.nodes.length;
      value.value = 'x';
      await Promise.resolve();
      await Promise.resolve();
      const afterInsert = {
        hostNodes: host.childNodes.length,
        text: host.childNodes[1]?.nodeValue ?? null,
      };
      projection.dispose(true);
      return {
        adoptedAtClaim,
        afterInsert,
        afterDetachDispose: host.childNodes.length,
      };
    }, html);

    expect(result.adoptedAtClaim).toBe(2);
    expect(result.afterInsert).toEqual({ hostNodes: 3, text: 'x' });
    expect(result.afterDetachDispose).toBe(0);
  });
  test('dispose(false) keeps a lazily created text and a second claim re-adopts it with zero mutation', async () => {
    const { generated, browser } = await prepare();
    const html = ssr(generated.loaded, 'RootText')({}, { bindings: { value: signal('') } });
    expect(html).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const result = await browser.evaluate(
      async ({ runtime, factories, parse, observe }, serverHtml) => {
        const host = parse(serverHtml);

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

        const observer = observe(host);
        firstValue.value = 'y';
        await Promise.resolve();
        await Promise.resolve();
        const afterOldSignalRecords = observer.take();
        const afterOldSignal = { text: text.nodeValue, mutations: afterOldSignalRecords.length };
        observer.disconnect();

        const secondValue = runtime.signal('x');
        const scope2 = new runtime.LifetimeScope();
        const reclaimObserver = observe(host);
        const second = runtime.claimRecipe(
          scope2,
          factories.createRootTextRecipe!(scope2, {
            props: {},
            bindings: { value: secondValue },
            propsChanged: runtime.signal(0),
          }),
          host,
        );
        const reclaimMutations = reclaimObserver.take();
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
      },
      html,
    );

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
  });

  describeLazyAndCursorCases();
});
