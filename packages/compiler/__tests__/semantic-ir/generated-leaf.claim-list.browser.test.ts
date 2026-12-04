/**
 * M08 list — real Chromium SSR→parse→claim→update→dispose vertical.
 *
 * The SSR string is produced by the generated `__ssr` on the Node side; the real
 * browser parser owns the nodes; the generated claim adopts exactly those nodes.
 * LOCAL Chromium only: not M13 and not M08 exit.
 *
 * Covered:
 *   - equal seed: zero claim-period mutations, marker/entry/text identity;
 *   - private draft: a count write refreshes its own slot without rebuilding an
 *     entry;
 *   - keyed reorder at update: the same `<li>` nodes move, markers move with
 *     them; childList moves are allowed and recorded as non-clean;
 *   - same-key replacement: identity kept, entry-local text re-renders;
 *   - insert/delete after a successful claim, with the list end as the fixed
 *     tail and entry-owner subscription accounting;
 *   - reorder at claim and server-empty → client insert (activation-only,
 *     explicitly non-clean);
 *   - duplicate-token multiplicity: mount→claim, claim insert→dispose(false)→
 *     reclaim, and cross-key reorder keep each occurrence's identity;
 *   - wire-more multiplicity / `u` mismatches: borrowed DOM untouched and no
 *     subscription opened;
 *   - an unsupported post-claim update fails closed before any DOM mutation
 *     (no `u` in the claimed tree) and recovers on the next legal value;
 *   - unkeyed positional claim and an entry-internal static directory claim;
 *   - dispose(false) keeps DOM and closes subscriptions, dispose(true) removes.
 *
 * The checks are DOM checks. Raw-byte/EOF truncation that the HTML parser
 * repairs into the same legal node is not distinguishable from a producer DOM
 * and is not asserted here; transport completeness is an HTTP/build property.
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
import type { PageModule, Probe, RuntimePage } from './generated-leaf.claim-list-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 list — Chromium claim, update and dispose', () => {
  test.each([
    {
      name: 'direct index expressions',
      mapper: `<li key={item.id}><b>{item.label}</b><i>{index + 1}</i><span>{item.label + ':' + (index + 1)}</span></li>`,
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
    async ({ mapper }) => {
      const generated = await prepare(
        fixture(`import { signal } from '@openelement/element';
function Indexed(props) {
  const items = signal([]);
  return <ul>{items.value.map((item, index) => ${mapper})}</ul>;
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
  test('keyed text refresh preserves equal live text and repairs outside edits in mount and claim', async () => {
    const generated = await prepare();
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
        observer.observe(host, { subtree: true, childList: true, characterData: true });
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
        observer.takeRecords();
        items.value = [row('a', 'Alpha'), row('b', 'Beta!')];
        const changedMutations = observer.takeRecords().map(({ type, target }) => ({
          type,
          index: target === first ? 0 : target === second ? 1 : -1,
        }));
        observer.disconnect();
        const updated = [...host.querySelectorAll('li')];
        const contents = updated.map((entry) => entry.textContent);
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
          { type: 'characterData', index: 0 },
          { type: 'characterData', index: 1 },
        ],
        contents: ['Alpha', 'Beta!'],
        trace: [
          'read:a',
          'coerce:a',
          'read:b',
          'coerce:b',
          'read:a',
          'coerce:a',
          'read:b',
          'coerce:b',
        ],
        sameNodes: true,
        subscriptions: 1,
        unsubscribed: 1,
        empty: true,
      });
    }
    await page.close();
  });
  test('equal seed is zero-mutation; reorder/update/insert/delete keep entry identity', async () => {
    const generated = await prepare();
    const serverOpen = { value: true };
    const serverItems = {
      value: [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ],
    };
    const serverCount = { value: 0 };
    const html = ssr(generated.loaded, 'Board')(
      {},
      { bindings: { open: serverOpen, items: serverItems, count: serverCount } },
    );

    const result = (await page.evaluate(async (serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const section = host.firstChild as Element;
      const ul = section.querySelector('ul') as Element;

      const open = runtime.signal(true);
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ]);
      const count = runtime.signal(0);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe!(scope, {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      });

      const markers = [...ul.childNodes].filter((node) => node.nodeType === 8);
      const lis = [...ul.querySelectorAll('li')];
      const firstText = lis[0]!.childNodes[1] as Text;
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, { subtree: true, childList: true, characterData: true });

      runtime.runtimeProbe.reset();
      let error: string | null = null;
      let projection: { readonly nodes: readonly Node[]; dispose(detach?: boolean): void } | null =
        null;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const claimMutations = mutations.length;
      const afterClaim = runtime.runtimeProbe.snapshot() as unknown as Probe;
      const seededIdentity = {
        sectionSame: host.firstChild === section,
        ulSame: section.querySelector('ul') === ul,
        liSame: [...ul.querySelectorAll('li')].every((li, index) => li === lis[index]),
        textSame: (ul.querySelectorAll('li')[0]!.childNodes[1] as Text) === firstText,
        markersSame: [...ul.childNodes]
          .filter((node) => node.nodeType === 8)
          .every((marker, index) => marker === markers[index]),
      };

      // Private draft: the count refresh touches only its own text slot.
      count.value = 9;
      await Promise.resolve();
      await Promise.resolve();
      const draft = {
        liSame: [...ul.querySelectorAll('li')].every((li, index) => li === lis[index]),
        texts: [...ul.querySelectorAll('li')].map((li) => li.textContent),
      };

      // Keyed reorder: nodes (and their key markers) move, not re-create.
      items.value = [
        { id: 'c', label: 'C' },
        { id: 'a', label: 'A' },
      ];
      await Promise.resolve();
      await Promise.resolve();
      const reordered = [...ul.querySelectorAll('li')];
      const reorder = {
        sameObjects: reordered[0] === lis[1] && reordered[1] === lis[0],
        texts: reordered.map((li) => li.textContent),
        markerCount: [...ul.childNodes].filter((node) => node.nodeType === 8).length,
      };

      // Same-key replacement: identity kept, entry-local text re-rendered.
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'c', label: 'C' },
      ];
      await Promise.resolve();
      await Promise.resolve();
      const replaced = [...ul.querySelectorAll('li')];
      const replacement = {
        sameObjects: replaced[0] === lis[0] && replaced[1] === lis[1],
        texts: replaced.map((li) => li.textContent),
      };

      // Insert a missing key; then delete an existing one (post-claim update).
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' },
      ];
      await Promise.resolve();
      await Promise.resolve();
      const inserted = [...ul.querySelectorAll('li')];
      const insert = {
        count: inserted.length,
        texts: inserted.map((li) => li.textContent),
        kept: inserted[0] === lis[0] && inserted[2] === lis[1],
      };
      const beforeDelete = runtime.runtimeProbe.snapshot();
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'c', label: 'C' },
      ];
      await Promise.resolve();
      await Promise.resolve();
      const deleted = [...ul.querySelectorAll('li')];
      const afterDelete = runtime.runtimeProbe.snapshot();
      const deletion = {
        count: deleted.length,
        texts: deleted.map((li) => li.textContent),
        unsubscribed: afterDelete.unsubscribed - beforeDelete.unsubscribed,
      };

      observer.disconnect();
      projection?.dispose(false);
      const afterDefaultDispose = {
        hostChildren: host.childNodes.length,
        sectionStillThere: host.contains(section),
      };

      // Re-claim the same DOM and detach-dispose to prove the range cleanup.
      const scope2 = new runtime.LifetimeScope();
      const recipe2 = factories.createBoardRecipe!(scope2, {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      });
      const second = runtime.claimRecipe(scope2, recipe2, host);
      const afterSecondClaim = {
        ulSame: section.querySelector('ul') === ul,
        liSame: [...ul.querySelectorAll('li')].every((li, index) => li === deleted[index]),
      };
      second.dispose(true);
      const afterDetachDispose = host.childNodes.length;

      return {
        error,
        claimMutations,
        afterClaim,
        seededIdentity,
        draft,
        reorder,
        replacement,
        insert,
        deletion,
        afterDefaultDispose,
        afterSecondClaim,
        afterDetachDispose,
      };
    }, html)) as {
      error: string | null;
      claimMutations: number;
      afterClaim: Probe;
      seededIdentity: {
        sectionSame: boolean;
        ulSame: boolean;
        liSame: boolean;
        textSame: boolean;
        markersSame: boolean;
      };
      draft: { liSame: boolean; texts: string[] };
      reorder: { sameObjects: boolean; texts: string[]; markerCount: number };
      replacement: { sameObjects: boolean; texts: string[] };
      insert: { count: number; texts: string[]; kept: boolean };
      deletion: { count: number; texts: string[]; unsubscribed: number };
      afterDefaultDispose: { hostChildren: number; sectionStillThere: boolean };
      afterSecondClaim: { ulSame: boolean; liSame: boolean };
      afterDetachDispose: number;
    };

    expect(result.error).toBeNull();
    expect(result.claimMutations).toBe(0);
    expect(result.seededIdentity).toEqual({
      sectionSame: true,
      ulSame: true,
      liSame: true,
      textSame: true,
      markersSame: true,
    });
    expect(result.afterClaim).toMatchObject({
      subscriptions: 4,
      unsubscribed: 0,
      projections: 1,
    });
    expect(result.draft.liSame).toBe(true);
    expect(result.draft.texts).toEqual(['A: 9', 'C: 9']);
    expect(result.reorder.sameObjects).toBe(true);
    expect(result.reorder.texts).toEqual(['C: 9', 'A: 9']);
    // 2 list markers + 2 key markers (no per-entry end marker).
    expect(result.reorder.markerCount).toBe(4);
    expect(result.replacement.sameObjects).toBe(true);
    expect(result.replacement.texts).toEqual(['A2: 9', 'C: 9']);
    expect(result.insert.count).toBe(3);
    expect(result.insert.texts).toEqual(['A2: 9', 'B: 9', 'C: 9']);
    expect(result.insert.kept).toBe(true);
    expect(result.deletion.count).toBe(2);
    expect(result.deletion.texts).toEqual(['A2: 9', 'C: 9']);
    expect(result.deletion.unsubscribed).toBe(1);
    expect(result.afterDefaultDispose).toEqual({ hostChildren: 1, sectionStillThere: true });
    expect(result.afterSecondClaim).toEqual({ ulSame: true, liSame: true });
    expect(result.afterDetachDispose).toBe(0);
    await page.close();
  });
  test('reorder at claim and server-empty insert: same nodes move, insert is non-clean', async () => {
    const generated = await prepare();
    const serverItems = {
      value: [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ],
    };
    const html = ssr(generated.loaded, 'Keyed')({}, { bindings: { items: serverItems } });

    const result = (await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const lis = [...ul.querySelectorAll('li')];
      const markers = [...ul.childNodes].filter((node) => node.nodeType === 8);
      const items = runtime.signal([
        { id: 'c', label: 'C' },
        { id: 'a', label: 'A' },
      ]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createKeyedRecipe!(scope, {
        props: {},
        bindings: { items },
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, { subtree: true, childList: true, characterData: true });
      runtime.runtimeProbe.reset();
      const projection = runtime.claimRecipe(scope, recipe, host);
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const afterClaim = runtime.runtimeProbe.snapshot() as unknown as Probe;
      const reordered = [...ul.querySelectorAll('li')];
      const reorderMarkers = [...ul.childNodes].filter((node) => node.nodeType === 8);
      const reorder = {
        sameObjects: reordered[0] === lis[1] && reordered[1] === lis[0],
        texts: reordered.map((li) => li.textContent),
        markerSetSame:
          reorderMarkers.length === markers.length &&
          markers.every((marker) => reorderMarkers.includes(marker)),
        markerText: reorderMarkers.map((marker) => (marker as Comment).nodeValue),
        endLast: (ul.lastChild as Comment).nodeValue === 'oe:/each',
      };
      const mutationList = [...mutations];
      observer.disconnect();
      projection.dispose(true);
      return {
        afterClaim,
        reorder,
        mutationList,
      };
    }, html)) as {
      afterClaim: Probe;
      reorder: {
        sameObjects: boolean;
        texts: string[];
        markerSetSame: boolean;
        markerText: string[];
        endLast: boolean;
      };
      mutationList: string[];
    };

    expect(result.afterClaim.subscriptions).toBe(1);
    expect(result.reorder.sameObjects).toBe(true);
    expect(result.reorder.texts).toEqual(['C', 'A']);
    expect(result.reorder.markerSetSame).toBe(true);
    expect(result.reorder.markerText).toEqual(['oe:each', 'oe:k:s:63', 'oe:k:s:61', 'oe:/each']);
    expect(result.reorder.endLast).toBe(true);
    // A claim-time reorder is explicitly non-clean: childList moves happened,
    // but no character data was rewritten.
    expect(result.mutationList).toContain('childList');
    expect(result.mutationList).not.toContain('characterData');

    // Server-empty → client insert is activation work, not a 0-mutation claim.
    const emptyHtml = ssr(generated.loaded, 'Empty')({}, { bindings: { items: { value: [] } } });
    const insertResult = (await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createEmptyRecipe!(scope, {
        props: {},
        bindings: { items },
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, { subtree: true, childList: true, characterData: true });
      runtime.runtimeProbe.reset();
      const projection = runtime.claimRecipe(scope, recipe, host);
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const afterClaim = runtime.runtimeProbe.snapshot() as unknown as Probe;
      const nodes = [...ul.childNodes];
      const snapshot = {
        markers: nodes.filter((node) => node.nodeType === 8).length,
        liTexts: [...ul.querySelectorAll('li')].map((li) => li.textContent),
        endLast: (ul.lastChild as Comment).nodeValue === 'oe:/each',
        mutations: [...mutations],
        afterClaim,
      };
      observer.disconnect();
      projection.dispose(true);
      snapshot.disposedChildren = host.childNodes.length;
      return snapshot;
    }, emptyHtml)) as {
      markers: number;
      liTexts: string[];
      endLast: boolean;
      mutations: string[];
      afterClaim: Probe;
      disposedChildren: number;
    };

    expect(insertResult.markers).toBe(4);
    expect(insertResult.liTexts).toEqual(['A', 'B']);
    expect(insertResult.endLast).toBe(true);
    expect(insertResult.mutations).toContain('childList');
    expect(insertResult.afterClaim.subscriptions).toBe(1);
    expect(insertResult.disposedChildren).toBe(0);
    await page.close();
  });
});
