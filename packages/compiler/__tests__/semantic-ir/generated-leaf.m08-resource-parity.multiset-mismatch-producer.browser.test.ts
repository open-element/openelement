/**
 * M08-4 logical dependency multiset, claim-mismatch diagnostic and
 * repeated-instance server producer (real Chromium, LOCAL).
 *
 * Split from `generated-leaf.m08-resource-parity.browser.test.ts` (Alpha18
 * wave 3b): the three tests are moved verbatim under their original describe
 * names, so the registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.m08-resource-parity-testlib.ts`.
 */

import { describe, expect, test } from 'vitest';
import { ssr } from './testlib/m08-browser-harness.ts';
import {
  FILE,
  S2_FIXTURE,
  S2_MAPPED_FIXTURE,
  TWICE_FIXTURE,
  newPage,
  renderBoard,
} from './generated-leaf.m08-resource-parity-testlib.ts';
import type {
  DependencyMultisetResult,
  MismatchDiagnosticResult,
  PageGlobals,
} from './generated-leaf.m08-resource-parity-testlib.ts';

describe('M08-4 exact logical dependency multiset', () => {
  test('each logical dependency opens one subscription per live appearance and dispose closes exactly those', async () => {
    const html = renderBoard();
    const page = await newPage(S2_FIXTURE);

    const result = (await page.evaluate(async (serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;
      const instrumentChildOwners = globals.__oeInstrumentChildOwners;

      const flush = async (): Promise<void> => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      };
      const dependencyCounts = (log: readonly string[]): Array<[string, number]> => {
        const counts = new Map<string, number>();
        for (const name of log) counts.set(name, (counts.get(name) ?? 0) + 1);
        return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
      };

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const log: string[] = [];
      const open = track(runtime, 'open', true, log);
      const items = track(
        runtime,
        'items',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        log,
      );
      const count = track(runtime, 'count', 0, log);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe!(scope, {
        props: {},
        bindings: { open: open.signal, items: items.signal, count: count.signal },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      const childOwners = instrumentChildOwners(runtime);
      const projection = runtime.claimRecipe(scope, recipe, host);
      const claimProbe = runtime.runtimeProbe.snapshot();
      const claimLog = [...log];
      const perDependency = dependencyCounts(claimLog);

      let before = runtime.runtimeProbe.snapshot();
      const beforeLog = log.length;
      count.signal.value = 9;
      await flush();
      const afterDraft = runtime.runtimeProbe.snapshot();
      const draft = {
        subscriptionDelta: afterDraft.subscriptions - before.subscriptions,
        logDelta: log.slice(beforeLog),
      };

      before = runtime.runtimeProbe.snapshot();
      const beforeReorderLog = log.length;
      items.signal.value = [
        { id: 'c', label: 'C' },
        { id: 'a', label: 'A' },
      ];
      await flush();
      const afterReorder = runtime.runtimeProbe.snapshot();
      const reorder = {
        subscriptionDelta: afterReorder.subscriptions - before.subscriptions,
        logDelta: log.slice(beforeReorderLog),
      };

      before = runtime.runtimeProbe.snapshot();
      const beforeInsertLog = log.length;
      const beforeInsertOwnerCount = childOwners.count;
      items.signal.value = [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const afterInsert = runtime.runtimeProbe.snapshot();
      const insert = {
        subscriptionDelta: afterInsert.subscriptions - before.subscriptions,
        ownerDelta: childOwners.count - beforeInsertOwnerCount,
        logDelta: log.slice(beforeInsertLog),
      };

      before = runtime.runtimeProbe.snapshot();
      const beforeRemoveLog = log.length;
      items.signal.value = [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const afterRemove = runtime.runtimeProbe.snapshot();
      const remove = {
        unsubscribedDelta: afterRemove.unsubscribed - before.unsubscribed,
        logDelta: log.slice(beforeRemoveLog),
      };

      before = runtime.runtimeProbe.snapshot();
      const beforeDisposeLog = log.length;
      projection.dispose(false);
      const afterDispose = runtime.runtimeProbe.snapshot();
      const dispose = {
        unsubscribedDelta: afterDispose.unsubscribed - before.unsubscribed,
        logDelta: log.slice(beforeDisposeLog),
      };

      // Fresh claim of the same parsed DOM: the exact multiset is re-opened,
      // never doubled by the disposed owner.
      const reclaimLog: string[] = [];
      const open2 = track(runtime, 'open', true, reclaimLog);
      const items2 = track(
        runtime,
        'items',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        reclaimLog,
      );
      const count2 = track(runtime, 'count', 0, reclaimLog);
      const scope2 = new runtime.LifetimeScope();
      const recipe2 = factories.createBoardRecipe!(scope2, {
        props: {},
        bindings: { open: open2.signal, items: items2.signal, count: count2.signal },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      const projection2 = runtime.claimRecipe(scope2, recipe2, host);
      const reclaimProbe = runtime.runtimeProbe.snapshot();
      const reclaimLogCopy = [...reclaimLog];
      projection2.dispose(false);
      scope2.dispose(false);
      return {
        claim: { probe: claimProbe, log: claimLog, perDependency },
        draft,
        reorder,
        insert,
        remove,
        dispose,
        reclaim: {
          probe: reclaimProbe,
          log: reclaimLogCopy,
          perDependency: dependencyCounts(reclaimLogCopy),
        },
      };
    }, html)) as DependencyMultisetResult;

    expect(result.claim.probe).toMatchObject({ subscriptions: 4, unsubscribed: 0 });
    expect(result.claim.perDependency).toEqual([
      ['count', 2],
      ['items', 1],
      ['open', 1],
    ]);
    expect([...result.claim.log].sort()).toEqual(['count', 'count', 'items', 'open']);

    expect(result.draft.subscriptionDelta).toBe(0);
    expect(result.draft.logDelta).toEqual([]);
    expect(result.reorder.subscriptionDelta).toBe(0);
    expect(result.reorder.logDelta).toEqual([]);
    expect(result.insert.subscriptionDelta).toBe(1);
    expect(result.insert.ownerDelta).toBe(1);
    expect(result.insert.logDelta).toEqual(['count']);
    expect(result.remove.unsubscribedDelta).toBe(1);
    expect(result.remove.logDelta).toEqual([]);
    expect(result.dispose.unsubscribedDelta).toBe(4);
    expect(result.dispose.logDelta).toEqual([]);
    expect(result.reclaim.probe).toMatchObject({
      subscriptions: 4,
      unsubscribed: 0,
      owners: 1,
      projections: 1,
    });
    expect(result.reclaim.perDependency).toEqual([
      ['count', 2],
      ['items', 1],
      ['open', 1],
    ]);
    console.log(
      `[M08-resource] dependency multiset claim=${JSON.stringify(result.claim.perDependency)} ` +
        `reclaim=${JSON.stringify(result.reclaim.perDependency)}`,
    );
    await page.close();
  }, 120_000);
});

describe('M08-4 claim-mismatch diagnostic', () => {
  test('a mismatch keeps the DOM path and appends the authored list location to the message only', async () => {
    expect(S2_MAPPED_FIXTURE.sourceMap).not.toBeNull();
    const html = renderBoard().replace('<!--oe:/each-->', '');
    const page = await newPage(S2_MAPPED_FIXTURE);

    const result = (await page.evaluate((serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const log: string[] = [];
      const open = track(runtime, 'open', true, log);
      const items = track(
        runtime,
        'items',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        log,
      );
      const count = track(runtime, 'count', 0, log);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe!(scope, {
        props: {},
        bindings: { open: open.signal, items: items.signal, count: count.signal },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      let caught: Record<string, unknown> | null = null;
      try {
        runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        caught = error as Record<string, unknown>;
      }
      scope.dispose(false);
      if (caught === null) throw new Error('claim did not throw');
      const json =
        typeof caught.toJSON === 'function'
          ? (caught.toJSON as () => Record<string, unknown>)()
          : null;
      return {
        code: typeof caught.code === 'string' ? caught.code : null,
        name: typeof caught.name === 'string' ? caught.name : null,
        phase: typeof caught.phase === 'string' ? caught.phase : null,
        severity: typeof caught.severity === 'string' ? caught.severity : null,
        recoverable: typeof caught.recoverable === 'boolean' ? caught.recoverable : null,
        message: typeof caught.message === 'string' ? caught.message : null,
        hasFile: 'file' in caught,
        hasLine: 'line' in caught,
        hasColumn: 'column' in caught,
        hasSpan: 'span' in caught,
        hasSource: 'source' in caught,
        json,
      };
    }, html)) as MismatchDiagnosticResult;

    expect(result.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.name).toBe('OpenElementError');
    expect(result.phase).toBe('csr');
    expect(result.severity).toBe('error');
    expect(result.recoverable).toBe(false);
    expect(result.message).toContain('list end is missing at /0/1/0/each/end');
    // The authored location is additive and message-only. S2_BOARD's list
    // expression is `items.value.map(...)` on source line 8, starting at
    // 1-based column 10 (the `<ul>` is column 5; the expression starts after
    // `<ul>{`). The suffix is asserted exactly, not merely "present".
    const AUTHORED = { line: 8, column: 10 } as const;
    expect(result.message).toBe(
      'OEIR_LEAF_CLAIM_MISMATCH: list end is missing at /0/1/0/each/end' +
        ` (authored ${FILE}:${AUTHORED.line}:${AUTHORED.column})`,
    );
    const located = / \(authored (.+):(\d+):(\d+)\)$/.exec(String(result.message));
    expect(located).not.toBeNull();
    expect(located![1]).toBe(FILE);
    expect(Number(located![2])).toBe(AUTHORED.line);
    expect(Number(located![3])).toBe(AUTHORED.column);
    // The authored location is now present in the MESSAGE ONLY. The error
    // object still carries no file/line/column/span/source field, and its
    // toJSON has no position key. Directory range-interior precision stays
    // deferred: the static sibling-range consumer keeps its
    // '[compiled-runtime] file#Component' label. The nested-directory
    // seed-mismatch DOM-path form remains NOT proven.
    expect(result.hasFile).toBe(false);
    expect(result.hasLine).toBe(false);
    expect(result.hasColumn).toBe(false);
    expect(result.hasSpan).toBe(false);
    expect(result.hasSource).toBe(false);
    expect(result.json).not.toBeNull();
    expect(result.json).not.toHaveProperty('file');
    expect(result.json).not.toHaveProperty('line');
    expect(result.json).not.toHaveProperty('column');
    expect(result.json).not.toHaveProperty('span');
    // `toJSON` does carry the message, so the file path is expected INSIDE that
    // string; it must not be a position field, and no position key may own it.
    expect(result.json!.message).toBe(result.message);
    const positionKeys = ['file', 'line', 'column', 'span', 'source'];
    expect(Object.keys(result.json!).filter((key) => positionKeys.includes(key))).toEqual([]);
    console.log(
      `[M08-resource] mismatch code=${String(result.code)} ` +
        `domPath=${String(result.message).includes('/0/1/0/each/end')} ` +
        `authored=${FILE}:${AUTHORED.line}:${AUTHORED.column} messageOnly=true`,
    );
    await page.close();
  }, 120_000);
});

describe('M08-4 repeated-instance server producer', () => {
  test('the same recipe inserted twice now emits two authored regions on the server', () => {
    // `TWICE_FIXTURE.loaded` is the instantiated generated module, so this test
    // exercises the real producer rather than a substring of the source text.
    expect(TWICE_FIXTURE.module).toContain('createTwiceRecipe');
    expect(TWICE_FIXTURE.module).toContain('function Twice__claim');
    expect(TWICE_FIXTURE.module).toContain('function Twice__ssr');
    expect(typeof TWICE_FIXTURE.loaded.Twice__ssr).toBe('function');
    const html = ssr(TWICE_FIXTURE.loaded, 'Twice')();
    // The exact bytes for `const item = <span>x</span>;
    // return <div>{item}{item}</div>;` — two authored insertion regions in
    // authored order, not a guessed shape.
    expect(html).toBe('<div><span>x</span><span>x</span></div>');
    const regions = [...html.matchAll(/<span[^>]*>x<\/span>/g)];
    expect(regions).toHaveLength(2);
    expect(regions[0]!.index).toBeLessThan(regions[1]!.index!);
    // This Node test pins the producer and its bytes only. The authoritative
    // server -> parse -> claim isolation evidence for the SAME recipe is
    // generated-leaf.claim.browser.clean-path-browser.test.ts (the `Duo` vertical:
    // claim probe projections=3 regions=3 owners=3 subs=2, 0 claim mutations).
    // This file does not duplicate that browser vertical.
    console.log(
      `[M08-resource] repeated-instance server producer present spans=${regions.length} ` +
        'authoritative-vertical=generated-leaf.claim.browser.clean-path-browser.test.ts ' +
        'projections=3 regions=3 owners=3 subs=2 claimMutations=0',
    );
  });
});
