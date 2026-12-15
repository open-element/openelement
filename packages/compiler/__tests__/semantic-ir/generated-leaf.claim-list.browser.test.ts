/**
 * Parse generated list SSR in Chromium. Equal claims preserve nodes and writes;
 * keyed updates reuse their entries and repair live DOM that has moved or drifted.
 * Board acceptance also covers wire mismatches, duplicate claim, and rollback.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  SETUPSUITE_TIMEOUT,
  fixture,
  page,
  prepare,
  setupSuite,
  ssr,
  teardownSuite,
} from './generated-leaf.claim-list-testlib.ts';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 list — Chromium claim, update and dispose', () => {
  test.each([
    {
      name: 'direct index expressions',
      mapper: `<li key={item.id}><b>{item.label}</b><i>{index + 1}</i><span>{item.label + ':' + (index + 1)}</span></li>`,
    },
    {
      name: 'mapper parameters named next and nextIndex',
      params: 'next, nextIndex',
      mapper: `<li key={next.id}><b>{next.label}</b><i>{nextIndex + 1}</i><span>{next.label + ':' + (nextIndex + 1)}</span></li>`,
    },
    {
      name: 'browser global and runtime helper as mapper parameters',
      params: 'document, displayValue',
      mapper: `<li key={document.id}><b>{document.label}</b><i>{displayValue + 1}</i><span>{document.label + ':' + (displayValue + 1)}</span></li>`,
    },
    {
      name: 'entry helpers, shorthand keys and nested shadowing',
      params: 'displayValue, Math',
      mapper: `{
        const removeNodes = displayValue.label;
        const document = Math + 1;
        const record = { removeNodes, document };
        return <li key={displayValue.id}><b>{record.removeNodes}</b><i>{record.document}</i><span>{((displayValue) => displayValue)(removeNodes) + ':' + document}</span></li>;
      }`,
    },
    {
      name: 'hoisted local helper with early return and index capture',
      mapper: `{
        const position = ordinal();
        function ordinal(): number {
          if (index === 0) return 1;
          return index + 1;
        }
        return <li key={item.id}><b>{item.label}</b><i>{position}</i><span>{item.label + ':' + ordinal()}</span></li>;
      }`,
    },
    {
      name: 'block local named activate',
      mapper: `{
        const activate = item.label;
        return <li key={item.id}><b>{activate}</b><i>{index + 1}</i><span>{activate + ':' + (index + 1)}</span></li>;
      }`,
    },
    {
      name: 'index-only block locals',
      mapper: `{
        const position = index + 1;
        return <li key={item.id}><b>{item.label}</b><i>{position}</i><span>{item.label + ':' + position}</span></li>;
      }`,
    },
    {
      name: 'item and index block locals',
      mapper: `{
        const label = item.label;
        const position = index + 1;
        const summary = label + ':' + position;
        return <li key={item.id}><b>{label}</b><i>{position}</i><span>{summary}</span></li>;
      }`,
    },
  ])(
    '$name claim without writes and refresh item/index independently on retained nodes',
    async ({ mapper, params = 'item, index' }) => {
      const generated = await prepare(
        fixture(`import { signal } from '@openelement/element';
function Indexed(props) {
  const items = signal([]);
  return <ul>{items.value.map((${params}) => ${mapper})}</ul>;
}
`),
      );
      const original = [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' },
      ];
      const html = ssr(generated.loaded, 'Indexed')(
        {},
        { bindings: { items: { value: original } } },
      );
      try {
        const result = await page.evaluate(
          ({ html, original }) => {
            const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
            const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
            const host = document.createElement('main');
            host.innerHTML = html;
            document.body.append(host);
            const borrowed = [...host.querySelectorAll('li')];
            const markers = borrowed.map((row) => row.previousSibling);
            const slots = borrowed.map((row) =>
              [...row.querySelectorAll('b, i, span')].map((slot) => slot.childNodes[1]),
            );
            const read = () => {
              const rows = [...host.querySelectorAll('li')];
              const identity = rows.map((row) => borrowed.indexOf(row));
              return {
                identity,
                values: rows.map((row) =>
                  [...row.querySelectorAll('b, i, span')].map((slot) => slot.textContent),
                ),
                slotsSame: rows.every((row, index) =>
                  [...row.querySelectorAll('b, i, span')].every(
                    (slot, slotIndex) => slot.childNodes[1] === slots[identity[index]!]![slotIndex],
                  ),
                ),
                markersSame: rows.every(
                  (row, index) => row.previousSibling === markers[identity[index]!],
                ),
              };
            };
            const server = read();
            const items = runtime.signal(original);
            const scope = new runtime.LifetimeScope();
            const recipe = factories.createIndexedRecipe!(scope, {
              props: {},
              bindings: { items },
            });
            const observer = new MutationObserver(() => {});
            observer.observe(host, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            });
            runtime.runtimeProbe.reset();
            try {
              const projection = runtime.claimRecipe(scope, recipe, host);
              const claimMutations = observer.takeRecords().map(({ type }) => type);
              const claimed = read();
              // Same item objects, new positions: only index-dependent values change.
              items.value = [original[2]!, original[0]!, original[1]!];
              const reordered = read();
              // Same keys and positions, a new item: index values must stay unchanged.
              const replacement = [original[2]!, { id: 'a', label: 'A2' }, original[1]!];
              items.value = replacement;
              const replaced = read();
              observer.takeRecords();
              projection.dispose(false);
              items.value = [];
              const disposed = read();
              const disposeMutations = observer.takeRecords().map(({ type }) => type);
              const afterDispose = runtime.runtimeProbe.snapshot();
              items.value = replacement;
              const secondScope = new runtime.LifetimeScope();
              try {
                const second = runtime.claimRecipe(
                  secondScope,
                  factories.createIndexedRecipe!(secondScope, { props: {}, bindings: { items } }),
                  host,
                );
                const reclaimed = read();
                const reclaimMutations = observer.takeRecords().map(({ type }) => type);
                second.dispose(true);
                return {
                  server,
                  claimed,
                  reordered,
                  replaced,
                  disposed,
                  reclaimed,
                  claimMutations,
                  disposeMutations,
                  reclaimMutations,
                  afterDispose,
                  afterDetach: runtime.runtimeProbe.snapshot(),
                  empty: host.childNodes.length === 0,
                };
              } finally {
                secondScope.dispose();
              }
            } finally {
              observer.disconnect();
              scope.dispose();
              host.remove();
            }
          },
          { html, original },
        );
        expect(result.server.values).toEqual([
          ['A', '1', 'A:1'],
          ['B', '2', 'B:2'],
          ['C', '3', 'C:3'],
        ]);
        expect(result.claimMutations).toEqual([]);
        expect(result.claimed).toEqual(result.server);
        expect(result.reordered.values).toEqual([
          ['C', '1', 'C:1'],
          ['A', '2', 'A:2'],
          ['B', '3', 'B:3'],
        ]);
        expect(result.replaced.values).toEqual([
          ['C', '1', 'C:1'],
          ['A2', '2', 'A2:2'],
          ['B', '3', 'B:3'],
        ]);
        for (const state of [result.reordered, result.replaced]) {
          expect(state.identity).toEqual([2, 0, 1]);
          expect(state.slotsSame).toBe(true);
          expect(state.markersSame).toBe(true);
        }
        expect(result.disposed).toEqual(result.replaced);
        expect(result.disposeMutations).toEqual([]);
        expect(result.afterDispose).toMatchObject({ subscriptions: 1, unsubscribed: 1 });
        expect(result.reclaimed).toEqual(result.replaced);
        expect(result.reclaimMutations).toEqual([]);
        expect(result.afterDetach).toMatchObject({ subscriptions: 2, unsubscribed: 2 });
        expect(result.empty).toBe(true);
      } finally {
        await page.close();
      }
    },
  );

  test('claimed distant swap moves two entries and later repairs outside row movement', async () => {
    const generated = await prepare();
    const original = Array.from({ length: 1000 }, (_, id) => ({ id, label: `Row ${id}` }));
    const html = ssr(generated.loaded, 'Keyed')({}, { bindings: { items: { value: original } } });
    const result = await page.evaluate(
      ({ html, original }) => {
        const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
        const host = document.createElement('main');
        host.innerHTML = html;
        document.body.append(host);
        const list = host.querySelector('ul')!;
        const before = [...list.querySelectorAll('li')];
        const scope = new runtime.LifetimeScope();
        const items = runtime.signal(original);
        const recipe = factories.createKeyedRecipe!(scope, { props: {}, bindings: { items } });
        const projection = runtime.claimRecipe(scope, recipe, host);
        const focused = before[500]!;
        const text = focused.childNodes[1]!;
        focused.contentEditable = 'true';
        focused.focus();
        const selection = document.getSelection()!;
        selection.setBaseAndExtent(text, 1, text, 3);

        const observer = new MutationObserver(() => {});
        observer.observe(list, { childList: true });
        const swapped = original.slice();
        [swapped[1], swapped[998]] = [swapped[998]!, swapped[1]!];
        items.value = swapped;
        const insertions = observer
          .takeRecords()
          .reduce((sum, record) => sum + record.addedNodes.length, 0);
        observer.disconnect();
        const after = [...list.querySelectorAll('li')];
        const expected = before.slice();
        [expected[1], expected[998]] = [expected[998]!, expected[1]!];
        const sameRows =
          after.length === expected.length && after.every((row, index) => row === expected[index]);
        const stationarySelection =
          document.activeElement === focused &&
          selection.anchorNode === text &&
          selection.anchorOffset === 1 &&
          selection.focusNode === text &&
          selection.focusOffset === 3;

        // Leave one marker in place without its row, and move another complete
        // entry out of order. A refresh still restores the owned DOM order.
        after[40]!.remove();
        const moved = after[80]!;
        const end = list.lastChild;
        list.insertBefore(moved.previousSibling!, end);
        list.insertBefore(moved, end);
        items.value = swapped.slice();
        const repaired = [...list.querySelectorAll('li')];
        const restored =
          repaired.length === expected.length &&
          repaired.every((row, index) => row === expected[index]);
        projection.dispose(true);
        scope.dispose();
        const empty = host.childNodes.length === 0;
        host.remove();
        return { insertions, sameRows, stationarySelection, restored, empty };
      },
      { html, original },
    );

    expect(result).toEqual({
      insertions: 4,
      sameRows: true,
      stationarySelection: true,
      restored: true,
      empty: true,
    });
    await page.close();
  });
  test('fresh keyed updates consume duplicate entries in order and compare raw keys strictly', async () => {
    await prepare();
    const result = await page.evaluate(() => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      const host = document.createElement('main');
      document.body.append(host);
      const referenceKey = {};
      const items = runtime.signal([
        { id: NaN, label: 'NaN' },
        { id: 'duplicate', label: 'first' },
        { id: 'duplicate', label: 'second' },
        { id: referenceKey, label: 'reference' },
        { id: 0, label: 'zero' },
      ]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createKeyedRecipe!(scope, { props: {}, bindings: { items } });
      const projection = runtime.insertRecipe(scope, recipe, host);
      const before = [...host.querySelectorAll('li')];
      items.value = [
        { id: referenceKey, label: 'reference update' },
        { id: 'duplicate', label: 'first update' },
        { id: -0, label: 'negative zero' },
        { id: 'duplicate', label: 'second update' },
        { id: NaN, label: 'new NaN entry' },
      ];
      const after = [...host.querySelectorAll('li')];
      const identity = after.map((entry) => before.indexOf(entry));
      const labels = after.map((entry) => entry.textContent);
      const oldNaNDetached = !before[0]!.isConnected;
      projection.dispose(true);
      scope.dispose();
      const empty = host.childNodes.length === 0;
      host.remove();
      return { identity, labels, oldNaNDetached, empty };
    });

    expect(result).toEqual({
      identity: [3, 1, 4, 2, -1],
      labels: [
        'reference update',
        'first update',
        'negative zero',
        'second update',
        'new NaN entry',
      ],
      oldNaNDetached: true,
      empty: true,
    });
    await page.close();
  });
  test('keyed attributes and text preserve read order and repair outside edits in mount and claim', async () => {
    // Both the mapper and its index may shadow names used by the generated updater and cleanup.
    const generated = await prepare(
      fixture(`import { signal } from '@openelement/element';
function Keyed() {
  const items = signal([]);
  return <ul>{items.value.map((next, removeNodes) => {
    const document = next;
    return <li key={document.id} data-label={document.label}>{document.label}</li>;
  })}</ul>;
}
`),
    );
    const html = ssr(generated.loaded, 'Keyed')(
      {},
      { bindings: { items: { value: [{ id: 'a', label: 'Alpha' }] } } },
    );
    const result = await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      return ['mount', 'claim'].map((mode) => {
        const host = document.createElement('main');
        document.body.append(host);
        // Claim borrows the first entry and creates the second at activation.
        if (mode === 'claim') host.innerHTML = serverHtml;
        const borrowed = host.querySelector('li');
        const items = runtime.signal<Array<{ id: string; label: unknown }>>([
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ]);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createKeyedRecipe!(scope, { props: {}, bindings: { items } });
        runtime.runtimeProbe.reset();
        const projection =
          mode === 'claim'
            ? runtime.claimRecipe(scope, recipe, host)
            : runtime.insertRecipe(scope, recipe, host);
        const entries = [...host.querySelectorAll('li')];
        const texts = entries.map((entry) => entry.childNodes[1] as Text);
        const first = texts[0]!;
        const second = texts[1]!;
        entries[1]!.contentEditable = 'true';
        entries[1]!.focus();
        const selected = document.getSelection()!;
        selected.setBaseAndExtent(second, 1, second, 3);
        const observer = new MutationObserver(() => {});
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        const trace: string[] = [];
        const row = (id: string, text: string) => ({
          id,
          get label() {
            trace.push(`read:${id}`);
            return {
              toString() {
                trace.push(`coerce:${id}`);
                return text;
              },
            };
          },
        });
        items.value = [row('a', 'Alpha'), row('b', 'Beta')];
        const equalMutations = observer.takeRecords().map(({ type }) => type);
        const keepsSelection =
          document.activeElement === entries[1] &&
          selected.anchorNode === second &&
          selected.anchorOffset === 1 &&
          selected.focusNode === second &&
          selected.focusOffset === 3;
        first.nodeValue = 'foreign';
        entries[0]!.setAttribute('data-label', 'outside');
        observer.takeRecords();
        items.value = [row('a', 'Alpha'), row('b', 'Beta!')];
        const changedMutations = observer.takeRecords().map(({ type, target }) => ({
          type,
          index:
            target === first || target === entries[0]
              ? 0
              : target === second || target === entries[1]
                ? 1
                : -1,
        }));
        observer.disconnect();
        const updated = [...host.querySelectorAll('li')];
        const contents = updated.map((entry) => [
          entry.getAttribute('data-label'),
          entry.textContent,
        ]);
        const sameNodes =
          (mode === 'mount' || borrowed === entries[0]) &&
          updated.length === entries.length &&
          updated.every(
            (entry, index) => entry === entries[index] && entry.childNodes[1] === texts[index],
          );
        projection.dispose(true);
        scope.dispose();
        const { subscriptions, unsubscribed } = runtime.runtimeProbe.snapshot();
        const empty = host.childNodes.length === 0;
        host.remove();
        return {
          mode,
          equalMutations,
          keepsSelection,
          changedMutations,
          contents,
          trace,
          sameNodes,
          subscriptions,
          unsubscribed,
          empty,
        };
      });
    }, html);

    for (const { mode, ...facts } of result) {
      expect(facts, mode).toEqual({
        equalMutations: [],
        keepsSelection: true,
        changedMutations: [
          { type: 'attributes', index: 0 },
          { type: 'characterData', index: 0 },
          { type: 'attributes', index: 1 },
          { type: 'characterData', index: 1 },
        ],
        contents: [
          ['Alpha', 'Alpha'],
          ['Beta!', 'Beta!'],
        ],
        trace: ['a', 'b', 'a', 'b'].flatMap((id) => [
          `read:${id}`,
          `coerce:${id}`,
          `read:${id}`,
          `coerce:${id}`,
        ]),
        sameNodes: true,
        subscriptions: 1,
        unsubscribed: 1,
        empty: true,
      });
    }
    await page.close();
  });
  test('claim adopts positional rows and nested entry directories', async () => {
    const generated = await prepare();
    const cases = [
      { name: 'Unkeyed', entries: ['a', 'b'], next: ['b', 'a', 'c'] },
      {
        name: 'DirectoryEntry',
        entries: [{ id: 'a' }, { id: 'b' }],
        next: [{ id: 'b' }, { id: 'a' }],
      },
    ].map((entry) => ({
      ...entry,
      html: ssr(generated.loaded, entry.name)(
        {},
        { bindings: { items: { value: entry.entries } } },
      ),
    }));
    try {
      const results = await page.evaluate((cases) => {
        const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        return cases.map(({ name, entries, next, html }) => {
          const host = document.createElement('main');
          host.innerHTML = html;
          const rows = () => [...host.querySelectorAll('li')];
          const leaves = () => [...host.querySelectorAll('b, i')];
          const borrowed = rows();
          const borrowedLeaves = leaves();
          const owner = new runtime.LifetimeScope();
          const items = runtime.signal<unknown[]>(entries);
          const observer = new MutationObserver(() => {});
          observer.observe(host, { subtree: true, childList: true, characterData: true });
          const recipe = recipes[`create${name}Recipe`]!(owner, { props: {}, bindings: { items } });
          const projection = runtime.claimRecipe(owner, recipe, host);
          const clean = observer.takeRecords().length === 0;
          items.value = next;
          const updated = rows();
          const retained = updated.map((row) => borrowed.indexOf(row));
          const retainedLeaves = leaves().map((leaf) => borrowedLeaves.indexOf(leaf));
          const text = updated.map((row) => row.textContent);
          projection.dispose(true);
          return { clean, retained, retainedLeaves, text, detached: !host.hasChildNodes() };
        });
      }, cases);
      expect(results).toEqual([
        {
          clean: true,
          retained: [0, 1, -1],
          retainedLeaves: [],
          text: ['b', 'a', 'c'],
          detached: true,
        },
        {
          clean: true,
          retained: [1, 0],
          retainedLeaves: [2, 3, 0, 1],
          text: ['xy', 'xy'],
          detached: true,
        },
      ]);
    } finally {
      await page.close();
    }
  });

  test.each(['flat', 'nested'])(
    'duplicate keys claim in occurrence order across a reorder; unsupported mount markers refuse claim (%s)',
    async (shape) => {
      const generated = await prepare(
        shape === 'flat'
          ? fixture()
          : fixture(`import { signal } from '@openelement/element';
function Keyed() {
  const items = signal([]);
  return <ul>{items.value.map((item, index) => {
    const text = item.label + index;
    return <li key={item.id}>{item.label ? <b>{text}</b> : null}</li>;
  })}</ul>;
}`),
      );
      const original = [
        { id: 'a', label: 'A1' },
        { id: 'b', label: 'B' },
        { id: 'a', label: 'A2' },
      ];
      const html = ssr(generated.loaded, 'Keyed')({}, { bindings: { items: { value: original } } });
      try {
        const result = await page.evaluate(
          ({ html, original }) => {
            const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
              __oeRuntime: RuntimePage;
              __oeModule: PageModule;
            };
            const host = document.createElement('main');
            host.innerHTML = html;
            document.body.append(host);
            const rows = () => [...host.querySelectorAll('li')];
            const borrowed = rows();
            const owner = new runtime.LifetimeScope();
            const reads: string[] = [];
            const items = runtime.signal<Array<{ id: unknown; label: string }>>(
              [original[0]!, original[2]!, original[1]!].map(({ id, label }) => ({
                get id() {
                  reads.push(label);
                  return id;
                },
                label,
              })),
            );
            const createRecipe = () =>
              recipes.createKeyedRecipe!(owner, { props: {}, bindings: { items } });
            const projection = runtime.claimRecipe(owner, createRecipe(), host);
            const reordered = rows().map((row) => borrowed.indexOf(row));
            const labels = rows().map((row) => row.textContent);
            projection.dispose(true);
            items.value = [{ id: {}, label: 'unsupported' }];
            const mounted = runtime.insertRecipe(owner, createRecipe(), host);
            const unsupported = rows()[0];
            const marker = unsupported!.previousSibling as Comment;
            mounted.dispose(false);
            const before = host.innerHTML;
            const observer = new MutationObserver(() => {});
            observer.observe(host, { subtree: true, childList: true, characterData: true });
            runtime.runtimeProbe.reset();
            let code: string | undefined;
            try {
              runtime.claimRecipe(owner, createRecipe(), host);
            } catch (error) {
              code = (error as { code?: string }).code;
            }
            return {
              reordered,
              labels,
              reads,
              code,
              marker: marker.data,
              writes: observer.takeRecords().length,
              same: rows()[0] === unsupported && host.innerHTML === before,
              subscriptions: runtime.runtimeProbe.snapshot().subscriptions,
            };
          },
          { html, original },
        );
        expect(result).toEqual({
          reordered: [0, 2, 1],
          reads: ['A1', 'A2', 'B'],
          labels: shape === 'flat' ? ['A1', 'A2', 'B'] : ['A10', 'A21', 'B2'],
          code: 'OEIR_LEAF_CLAIM_MISMATCH',
          marker: 'oe:k:u',
          writes: 0,
          same: true,
          subscriptions: 0,
        });
      } finally {
        await page.close();
      }
    },
  );

  test('a list waits for the enclosing shared cursor before opening subscriptions or inserting', async () => {
    const generated = await prepare();
    const html = ssr(generated.loaded, 'SharedList')({}, { bindings: { items: { value: [] } } });
    try {
      const result = await page.evaluate((html) => {
        const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        const host = document.createElement('main');
        host.innerHTML = html;
        const root = host.firstChild;
        const extra = host.appendChild(document.createElement('i'));
        const owner = new runtime.LifetimeScope();
        const items = runtime.signal([{ id: 'a', label: 'A' }]);
        const recipe = recipes.createSharedListRecipe!(owner, { props: {}, bindings: { items } });
        const observer = new MutationObserver(() => {});
        observer.observe(host, { subtree: true, childList: true, characterData: true });
        runtime.runtimeProbe.reset();
        let code: string | undefined;
        try {
          runtime.claimRecipe(owner, recipe, host);
        } catch (error) {
          code = (error as { code?: string }).code;
        }
        const failed = {
          code,
          writes: observer.takeRecords().length,
          subscriptions: runtime.runtimeProbe.snapshot().subscriptions,
          same: host.firstChild === root && host.lastChild === extra,
        };
        extra.remove();
        const projection = runtime.claimRecipe(owner, recipe, host);
        const recovered = host.querySelector('li')?.textContent;
        projection.dispose(true);
        return { failed, recovered, detached: !host.hasChildNodes() };
      }, html);
      expect(result).toEqual({
        failed: { code: 'OEIR_LEAF_CLAIM_MISMATCH', writes: 0, subscriptions: 0, same: true },
        recovered: 'A',
        detached: true,
      });
    } finally {
      await page.close();
    }
  });

  const subscribedRows = () =>
    fixture(`import { signal } from '@openelement/element';
function Rows() {
  const items = signal([]);
  const count = signal(1);
  return <ul>{items.value.map((item) => <li key={item.id}><b>{count.value}</b>{item.label}</li>)}</ul>;
}`);

  test.each(['mount', 'claim'])(
    '%s releases only new owners on failure and deletes in previous order',
    async (mode) => {
      const generated = await prepare(subscribedRows());
      const original = ['a', 'b', 'c', 'c', 'd'].map((id, index) => ({ id, label: String(index) }));
      const html = ssr(generated.loaded, 'Rows')(
        {},
        { bindings: { items: { value: original }, count: { value: 1 } } },
      );
      try {
        const result = await page.evaluate(
          ({ mode, html, original }) => {
            const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
              __oeRuntime: RuntimePage;
              __oeModule: PageModule;
            };
            const host = document.createElement('main');
            if (mode === 'claim') host.innerHTML = html;
            let subscriptions = 0;
            const released: number[] = [];
            const count = {
              value: 1,
              subscribe() {
                const id = subscriptions++;
                return () => released.push(id);
              },
            };
            const items = runtime.signal(original);
            const owner = new runtime.LifetimeScope();
            const recipe = recipes.createRowsRecipe!(owner, {
              props: {},
              bindings: { items, count },
            });
            const projection =
              mode === 'mount'
                ? runtime.insertRecipe(owner, recipe, host)
                : runtime.claimRecipe(owner, recipe, host);
            const rows = () => [...host.querySelectorAll('li')];
            const before = rows();
            const identity = () => rows().map((row) => before.indexOf(row));
            const fresh = { id: 'e', label: 'new' };
            const failure = new Error('interrupted after subscription');
            const bad = {
              id: 'bad',
              get label(): string {
                throw failure;
              },
            };
            let originalError = false;
            try {
              items.value = [
                original[0]!,
                original[2]!,
                fresh,
                original[1]!,
                { ...fresh, id: 'f' },
                original[3]!,
                bad,
              ];
            } catch (error) {
              originalError = error === failure;
            }
            const rollback = { originalError, released: released.splice(0), identity: identity() };
            items.value = [original[0]!, original[4]!, fresh, original[2]!];
            const mixed = { released: released.splice(0), identity: identity() };
            items.value = [];
            const cleared = { released: released.splice(0), identity: identity() };
            projection.dispose(true);
            owner.dispose();
            return { rollback, mixed, cleared, released };
          },
          { mode, html, original },
        );
        expect(result).toEqual({
          rollback: { originalError: true, released: [7, 6, 5], identity: [0, 1, 2, 3, 4] },
          mixed: { released: [1, 3], identity: [0, 4, -1, 2] },
          cleared: { released: [0, 4, 8, 2], identity: [] },
          released: [],
        });
      } finally {
        await page.close();
      }
    },
  );

  test('failed claim list additions release every new subscription and leave rows available for retry', async () => {
    const generated = await prepare(subscribedRows());
    const first = { id: 'a', label: 'A' };
    const html = ssr(generated.loaded, 'Rows')(
      {},
      { bindings: { items: { value: [first] }, count: { value: 1 } } },
    );
    try {
      const result = await page.evaluate(
        ({ html, first }) => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
          };
          const host = document.createElement('main');
          host.innerHTML = html;
          const borrowed = host.querySelector('li');
          const marker = borrowed?.previousSibling;
          const sameSeed = () =>
            host.querySelector('li') === borrowed && borrowed?.previousSibling === marker;
          const second = { id: 'b', label: 'B' };
          const third = { id: 'c', label: 'C' };
          const failure = new Error('late row failed');
          const bad = {
            id: 'bad',
            get label(): string {
              throw failure;
            },
          };
          const items = runtime.signal([first, second, third, bad]);
          const count = runtime.signal(1) as {
            value: number;
            subscribe(listener: (value: number) => void): () => void;
          };
          let failCleanup = false;
          const trackedCount = {
            get value() {
              return count.value;
            },
            subscribe(listener: (value: number) => void) {
              const unsubscribe = count.subscribe(listener);
              return () => {
                unsubscribe();
                if (failCleanup) throw new Error('row cleanup failed');
              };
            },
          };
          const owner = new runtime.LifetimeScope();
          const recipe = recipes.createRowsRecipe!(owner, {
            props: {},
            bindings: { items, count: trackedCount },
          });
          const claim = () => runtime.claimRecipe(owner, recipe, host);
          const live = () => {
            const { subscriptions, unsubscribed } = runtime.runtimeProbe.snapshot();
            return subscriptions - unsubscribed;
          };
          const fail = (action: () => void) => {
            let originalError = false;
            try {
              action();
            } catch (error) {
              originalError = error === failure;
            }
            return {
              originalError,
              live: live(),
              sameSeed: sameSeed(),
              sameHtml: host.innerHTML === html,
            };
          };
          runtime.runtimeProbe.reset();
          const strict = fail(claim);
          items.value = [first];
          const projection = claim();
          const before = live();
          const append = fail(() => {
            items.value = [first, second, third, bad];
          });
          failCleanup = true;
          const prepend = fail(() => {
            items.value = [second, first, third, bad];
          });
          failCleanup = false;
          items.value = [second, first];
          count.value = 2;
          const rows = [...host.querySelectorAll('li')];
          const recovered = {
            texts: rows.map((row) => row.textContent),
            sameSeed: rows[1] === borrowed && borrowed?.previousSibling === marker,
            live: live(),
          };
          projection.dispose(true);
          owner.dispose();
          return {
            strict,
            before,
            append,
            prepend,
            recovered,
            after: live(),
            empty: !host.hasChildNodes(),
          };
        },
        { html, first },
      );
      const rolledBack = { originalError: true, sameSeed: true, sameHtml: true };
      expect(result).toEqual({
        strict: { ...rolledBack, live: 0 },
        before: 2,
        append: { ...rolledBack, live: 2 },
        prepend: { ...rolledBack, live: 2 },
        recovered: { texts: ['2B', '2A'], sameSeed: true, live: 3 },
        after: 0,
        empty: true,
      });
    } finally {
      await page.close();
    }
  });

  test('a bare mount-only nested list bounds newly grown rows before the next group', async () => {
    const generated = fixture(`import { signal } from '@openelement/element';
function Bare() {
  const groups = signal([]);
  return <select>{groups.value.map((group) =>
    group.map((item) => <option key={item} data-id={item}>row</option>)
  )}</select>;
}`);
    expect(generated.loaded).not.toHaveProperty('Bare__ssr');
    await prepare(generated);
    try {
      const result = await page.evaluate(() => {
        const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        const host = document.createElement('main');
        const groups = runtime.signal([['A1'], ['B1']]);
        const owner = new runtime.LifetimeScope();
        const projection = runtime.insertRecipe(
          owner,
          recipes.createBareRecipe!(owner, { props: {}, bindings: { groups } }),
          host,
        );
        const ids = () => [...host.querySelectorAll('option')].map((option) => option.dataset.id);
        groups.value = [['A1', 'A2'], ['B1'], ['C1']];
        const grown = ids();
        groups.value = [[], ['B2'], ['C1', 'C2']];
        const shrunk = ids();
        projection.dispose(true);
        return { grown, shrunk, detached: !host.hasChildNodes() };
      });
      expect(result).toEqual({
        grown: ['A1', 'A2', 'B1', 'C1'],
        shrunk: ['B2', 'C1', 'C2'],
        detached: true,
      });
    } finally {
      await page.close();
    }
  });
});
