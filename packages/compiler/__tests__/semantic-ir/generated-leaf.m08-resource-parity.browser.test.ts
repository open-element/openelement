/**
 * M08-4 resource-parity lane — LOCAL Chromium negatives and two-region resource
 * accounting.
 *
 * The existing S2 vertical (`generated-leaf.s2-ssr-claim.browser.test.ts`)
 * records the positive SSR → parse → claim → update → dispose chain. This file
 * adds only the resource/negative edges that were still open:
 *
 *   - a list-entry activation throw releases every subscription that is open
 *     at the throw and leaves the borrowed DOM in place (an earlier dynamic write is allowed to
 *     remain; the claim is not a byte transaction);
 *   - one throwing cleanup does not suppress the other cleanups or any live
 *     subscription, in both dispose(false) and dispose(true);
 *   - the consumer fixture disposes the old projection before rebuilding the
 *     same host, so subscriptions do not accumulate; the runtime has no host
 *     registry, so the undisposed path is recorded as a gap, not auto-rejected;
 *   - a two-root / two-list SSR → parse → claim keeps two regions with separate
 *     entry owners and exact per-dependency subscriptions, then exercises
 *     dispose(false) and dispose(true);
 *   - the S2 Board's logical dependency multiset is exact per phase;
 *   - the claim-mismatch diagnostic keeps its code and DOM path and now ends
 *     with the authored `file:line:column` in the MESSAGE ONLY. The error
 *     object still has no structured position field. Directory range-interior
 *     precision stays deferred (the static sibling-range consumer keeps its
 *     `[compiled-runtime] file#Component` label) and the nested-directory
 *     seed-mismatch DOM-path form is not proven here;
 *   - the repeated-insertion fixture now has a server producer
 *     (`Twice__ssr`), so this file pins the produced bytes only. The
 *     authoritative server → parse → claim isolation witness for the SAME
 *     recipe is `generated-leaf.composition-ssr.browser.test.ts` (claim probe
 *     projections=3 regions=3 owners=3 subs=2, 0 claim mutations), so this
 *     file does not duplicate that browser vertical.
 *
 * Not claimed by this file: M08 exit, TSX-18/TSX-30 pass, the repeated-
 * instance claim vertical (owned by the composition browser suite above),
 * Firefox/WebKit/M13, a public ABI or release evidence. The eight browser
 * tests are LOCAL Chromium (147.0.7727.15) only; the repeated-instance
 * producer test is a Node static/SSR assertion.
 */

import { describe, expect, test } from 'vitest';
import {
  S2_FIXTURE,
  S2_INITIAL,
  newPage,
  renderBoard,
} from './generated-leaf.m08-resource-parity-testlib.ts';
import type {
  ActivationThrowResult,
  CleanupRun,
  PageGlobals,
  ProjectionPage,
} from './generated-leaf.m08-resource-parity-testlib.ts';

describe('M08-4 list activation throw', () => {
  test('a throwing entry activation releases owner subscriptions without deleting borrowed DOM', async () => {
    const html = renderBoard(S2_INITIAL, true, 0);
    expect(html).toBe(
      '<section><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul><p id="draft" contenteditable="true">note</p></section>',
    );
    const page = await newPage(S2_FIXTURE);

    const result = (await page.evaluate((serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;
      const sameNodes = globals.__oeSameNodes;

      const host = document.createElement('div');
      document.body.innerHTML = '';
      document.body.appendChild(host);
      host.innerHTML = serverHtml;
      const section = host.firstChild as Element;
      const ul = section.querySelector('ul') as Element;
      const lis = [...ul.querySelectorAll('li')];
      const ulChildren = [...ul.childNodes];
      const sectionChildren = [...section.childNodes];

      const subscribeLog: string[] = [];
      const open = track(runtime, 'open', true, subscribeLog);
      const items = track(
        runtime,
        'items',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        subscribeLog,
      );
      // Entry 1 reads count for its compare-write (1) and for the binding
      // snapshot (2). Entry 2's compare-write is the third read: throwing there
      // happens after entry 1 wrote and subscribed, but before entry 2 activates.
      const count = track(runtime, 'count', 7, subscribeLog, 3);

      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe!(scope, {
        props: {},
        bindings: { open: open.signal, items: items.signal, count: count.signal },
        propsChanged: runtime.signal(0),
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

      runtime.runtimeProbe.reset();
      let error: string | null = null;
      try {
        runtime.claimRecipe(scope, recipe, host);
        error = 'NO_THROW';
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();

      const probe = runtime.runtimeProbe.snapshot();
      const afterLis = [...ul.querySelectorAll('li')];
      const identity =
        host.firstChild === section &&
        section.querySelector('ul') === ul &&
        sameNodes(sectionChildren, [...section.childNodes]) &&
        sameNodes(ulChildren, [...ul.childNodes]) &&
        afterLis.length === lis.length &&
        afterLis.every((li, index) => li === lis[index]);
      const texts = afterLis.map((li) => li.textContent);
      const stillInHost = host.contains(section);
      const failed = {
        error,
        mutations: [...mutations],
        texts,
        identity,
        stillInHost,
        probe,
        log: [...subscribeLog],
        openStats: { ...open.stats },
        itemsStats: { ...items.stats },
        countStats: { ...count.stats },
      };
      scope.dispose(false);

      // Bounded recovery on the same borrowed DOM: the first entry's allowed
      // write stays, the fresh claim writes the second entry and adopts the
      // same nodes. This is a new consumer step, not a rollback of the first.
      const retryLog: string[] = [];
      const retryOpen = track(runtime, 'open', true, retryLog);
      const retryItems = track(
        runtime,
        'items',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        retryLog,
      );
      const retryCount = track(runtime, 'count-retry', 7, retryLog);
      const retryScope = new runtime.LifetimeScope();
      const retryRecipe = factories.createBoardRecipe!(retryScope, {
        props: {},
        bindings: {
          open: retryOpen.signal,
          items: retryItems.signal,
          count: retryCount.signal,
        },
        propsChanged: runtime.signal(0),
      });
      const retryMutations: string[] = [];
      const retryObserver = new MutationObserver((records) => {
        for (const record of records) retryMutations.push(record.type);
      });
      retryObserver.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      runtime.runtimeProbe.reset();
      let retryError: string | null = null;
      let retryProjection: ProjectionPage | null = null;
      try {
        retryProjection = runtime.claimRecipe(retryScope, retryRecipe, host);
      } catch (caught) {
        retryError = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of retryObserver.takeRecords()) retryMutations.push(record.type);
      retryObserver.disconnect();
      const retryProbe = runtime.runtimeProbe.snapshot();
      const retryLis = [...ul.querySelectorAll('li')];
      const retryTexts = retryLis.map((li) => li.textContent);
      const retryIdentity =
        host.firstChild === section &&
        retryLis.length === 2 &&
        retryLis.every((li, index) => li === lis[index]);
      retryProjection?.dispose(false);
      const afterDispose = runtime.runtimeProbe.snapshot();
      retryScope.dispose(false);
      return {
        ...failed,
        retry: {
          error: retryError,
          mutations: [...retryMutations],
          texts: retryTexts,
          identity: retryIdentity,
          probe: retryProbe,
          afterDispose,
          log: [...retryLog],
          countStats: { ...retryCount.stats },
        },
      };
    }, html)) as ActivationThrowResult;

    expect(result.error).toContain('tracked activation throw: count');
    // The earlier dynamic write is deliberately not rolled back; this is the
    // documented non-transactional claim contract, not a missing transaction.
    expect(result.mutations).toEqual(['characterData']);
    expect(result.texts).toEqual(['A: 7', 'C: 0']);
    expect(result.identity).toBe(true);
    expect(result.stillInHost).toBe(true);
    expect(result.probe).toMatchObject({
      owners: 1,
      projections: 0,
      rangeCleanups: 0,
      subscriptions: 2,
      unsubscribed: 2,
      disposed: 0,
    });
    expect(result.log).toEqual(['open', 'count']);
    expect(result.openStats).toMatchObject({ opened: 1, closed: 1 });
    expect(result.itemsStats).toMatchObject({ opened: 0, closed: 0 });
    expect(result.countStats).toMatchObject({ reads: 3, opened: 1, closed: 1 });

    expect(result.retry.error).toBeNull();
    expect(result.retry.mutations).toEqual(['characterData']);
    expect(result.retry.texts).toEqual(['A: 7', 'C: 7']);
    expect(result.retry.identity).toBe(true);
    expect(result.retry.probe).toMatchObject({
      owners: 1,
      projections: 1,
      subscriptions: 4,
      unsubscribed: 0,
      disposed: 0,
    });
    expect(result.retry.afterDispose).toMatchObject({
      unsubscribed: 4,
      disposed: 1,
    });
    expect(result.retry.log).toEqual(['open', 'count-retry', 'count-retry', 'items']);
    expect(result.retry.countStats).toMatchObject({ opened: 2, closed: 2 });
    console.log(
      `[M08-resource] activation-throw opened=${result.probe.subscriptions} closed=${result.probe.unsubscribed} ` +
        `borrowed=${result.stillInHost} writes=${result.mutations.length} retry-subs=${result.retry.probe.subscriptions}`,
    );
    await page.close();
  }, 120_000);
});

describe('M08-4 throwing cleanup', () => {
  test('one throwing cleanup still closes every other cleanup and subscription in both dispose modes', async () => {
    const html = renderBoard();
    const page = await newPage(S2_FIXTURE);

    const result = (await page.evaluate((serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;
      const sameNodes = globals.__oeSameNodes;

      const run = (detach: boolean): CleanupRun => {
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        host.innerHTML = serverHtml;
        const section = host.firstChild as Element;
        const ul = section.querySelector('ul') as Element;
        const lis = [...ul.querySelectorAll('li')];
        const ulChildren = [...ul.childNodes];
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
        const projection = runtime.claimRecipe(scope, recipe, host);
        const claimSubscriptions = runtime.runtimeProbe.snapshot().subscriptions;

        const order: string[] = [];
        projection.owner.add(() => order.push('normal-1'));
        projection.owner.add(() => {
          order.push('throwing');
          throw new Error('cleanup boom');
        });
        projection.owner.add(() => order.push('normal-2'));

        const before = runtime.runtimeProbe.snapshot();
        let error: string | null = null;
        try {
          projection.dispose(detach);
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        }
        const after = runtime.runtimeProbe.snapshot();
        let secondError: string | null = null;
        try {
          projection.dispose(detach);
        } catch (caught) {
          secondError = caught instanceof Error ? caught.message : String(caught);
        }
        const afterSecond = runtime.runtimeProbe.snapshot();
        const identity =
          section.querySelector('ul') === ul &&
          (detach
            ? true
            : sameNodes(ulChildren, [...ul.childNodes]) &&
              [...ul.querySelectorAll('li')].every((li, index) => li === lis[index]));
        return {
          error,
          secondError,
          order,
          subscriptionsDelta: after.subscriptions - before.subscriptions,
          unsubscribedDelta: after.unsubscribed - before.unsubscribed,
          secondUnsubscribedDelta: afterSecond.unsubscribed - after.unsubscribed,
          stillInHost: host.contains(section),
          hostChildren: host.childNodes.length,
          claimSubscriptions,
          identity,
          opened: [{ ...open.stats }, { ...items.stats }, { ...count.stats }],
          closed: [{ ...open.stats }, { ...items.stats }, { ...count.stats }],
        };
      };

      return { keep: run(false), detach: run(true) };
    }, html)) as { readonly keep: CleanupRun; readonly detach: CleanupRun };

    for (const [label, run] of Object.entries(result)) {
      expect(run.error, label).toBe('cleanup boom');
      expect(run.secondError, label).toBeNull();
      expect(run.order, label).toEqual(['normal-2', 'throwing', 'normal-1']);
      expect(run.subscriptionsDelta, label).toBe(0);
      expect(run.unsubscribedDelta, label).toBe(run.claimSubscriptions);
      expect(run.unsubscribedDelta, label).toBe(4);
      expect(run.secondUnsubscribedDelta, label).toBe(0);
      expect(run.identity, label).toBe(true);
      expect(run.claimSubscriptions, label).toBe(4);
      expect(run.opened.map((stats) => [stats.name, stats.opened])).toEqual([
        ['open', 1],
        ['items', 1],
        ['count', 2],
      ]);
      expect(run.closed.map((stats) => [stats.name, stats.closed])).toEqual([
        ['open', 1],
        ['items', 1],
        ['count', 2],
      ]);
    }
    expect(result.keep.stillInHost).toBe(true);
    expect(result.keep.hostChildren).toBe(1);
    expect(result.detach.stillInHost).toBe(false);
    expect(result.detach.hostChildren).toBe(0);
    console.log(
      `[M08-resource] cleanup-throw keep=${result.keep.stillInHost} detach=${result.detach.hostChildren} ` +
        `unsub=${result.keep.unsubscribedDelta}/${result.detach.unsubscribedDelta} order=${result.keep.order.join('>')}`,
    );
    await page.close();
  }, 120_000);
});
