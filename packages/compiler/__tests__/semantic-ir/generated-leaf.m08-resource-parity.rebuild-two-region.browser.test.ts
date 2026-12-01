/**
 * M08-4 same-host rebuild and two-region SSR -> parse -> claim parity
 * (real Chromium, LOCAL).
 *
 * Split from `generated-leaf.m08-resource-parity.browser.test.ts` (Alpha18
 * wave 3b): the four tests are moved verbatim under their original describe
 * names, so the registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.m08-resource-parity-testlib.ts`.
 */

import { describe, expect, test } from 'vitest';
import {
  S2_FIXTURE,
  TWO_REGION_FIXTURE,
  newPage,
  renderBoard,
  renderPair,
} from './generated-leaf.m08-resource-parity-testlib.ts';
import type {
  PageGlobals,
  ProjectionPage,
  RebuildResult,
  TwoRegionResult,
} from './generated-leaf.m08-resource-parity-testlib.ts';

describe('M08-4 same-host rebuild', () => {
  test('the consumer disposes the old projection before replacing the live host bytes', async () => {
    const html = renderBoard();
    const page = await newPage(S2_FIXTURE);

    const result = (await page.evaluate(async (serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;

      const flush = async (): Promise<void> => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      };

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const sectionA = host.firstChild as Element;
      const logA: string[] = [];
      const openA = track(runtime, 'open-a', true, logA);
      const itemsA = track(
        runtime,
        'items-a',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        logA,
      );
      const countA = track(runtime, 'count-a', 0, logA);
      const scopeA = new runtime.LifetimeScope();
      const recipeA = factories.createBoardRecipe!(scopeA, {
        props: {},
        bindings: { open: openA.signal, items: itemsA.signal, count: countA.signal },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      const projectionA = runtime.claimRecipe(scopeA, recipeA, host);
      const claimA = runtime.runtimeProbe.snapshot();
      countA.signal.value = 9;
      await flush();
      projectionA.dispose(false);
      const disposeA = runtime.runtimeProbe.snapshot();
      const oldStillBeforeReplace = host.contains(sectionA);

      host.innerHTML = serverHtml;
      const sectionB = host.firstChild as Element;
      const oldConnectedAfterReplace = document.contains(sectionA);
      const logB: string[] = [];
      const openB = track(runtime, 'open-b', true, logB);
      const itemsB = track(
        runtime,
        'items-b',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        logB,
      );
      const countB = track(runtime, 'count-b', 0, logB);
      const scopeB = new runtime.LifetimeScope();
      const recipeB = factories.createBoardRecipe!(scopeB, {
        props: {},
        bindings: { open: openB.signal, items: itemsB.signal, count: countB.signal },
        propsChanged: runtime.signal(0),
      });
      const mutationsB: string[] = [];
      const observerB = new MutationObserver((records) => {
        for (const record of records) mutationsB.push(record.type);
      });
      observerB.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      runtime.runtimeProbe.reset();
      const projectionB = runtime.claimRecipe(scopeB, recipeB, host);
      for (const record of observerB.takeRecords()) mutationsB.push(record.type);
      observerB.disconnect();
      const claimB = runtime.runtimeProbe.snapshot();
      const textsB = [...host.querySelectorAll('li')].map((li) => li.textContent);
      const newSection = host.firstChild === sectionB && sectionB !== sectionA;
      projectionB.dispose(true);
      const disposeB = runtime.runtimeProbe.snapshot();
      return {
        claimA,
        disposeA,
        oldStillBeforeReplace,
        oldConnectedAfterReplace,
        claimB,
        mutationB: [...mutationsB],
        textsB,
        newSection,
        disposeB,
        hostChildrenAfterB: host.childNodes.length,
      };
    }, html)) as RebuildResult;

    expect(result.claimA).toMatchObject({ owners: 1, projections: 1, subscriptions: 4 });
    expect(result.disposeA).toMatchObject({
      unsubscribed: result.claimA.subscriptions,
      disposed: 1,
    });
    expect(result.oldStillBeforeReplace).toBe(true);
    expect(result.oldConnectedAfterReplace).toBe(false);
    expect(result.claimB).toMatchObject({
      owners: 1,
      projections: 1,
      subscriptions: result.claimA.subscriptions,
      unsubscribed: 0,
    });
    expect(result.claimB.subscriptions).not.toBe(result.claimA.subscriptions * 2);
    expect(result.mutationB).toEqual([]);
    expect(result.textsB).toEqual(['A: 0', 'C: 0']);
    expect(result.newSection).toBe(true);
    expect(result.disposeB).toMatchObject({
      unsubscribed: result.claimB.subscriptions,
      disposed: 1,
    });
    expect(result.hostChildrenAfterB).toBe(0);
    console.log(
      `[M08-resource] rebuild claimA=${result.claimA.subscriptions} disposeA=${result.disposeA.unsubscribed} ` +
        `claimB=${result.claimB.subscriptions} disposeB=${result.disposeB.unsubscribed} mutationsB=${result.mutationB.length}`,
    );
    await page.close();
  }, 120_000);

  test('gap: with no host registry an undisposed replacement leaks the old subscription set', async () => {
    const html = renderBoard();
    const page = await newPage(S2_FIXTURE);

    const result = (await page.evaluate((serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const sectionA = host.firstChild as Element;
      const scopeA = new runtime.LifetimeScope();
      const logA: string[] = [];
      const openA = track(runtime, 'open-a', true, logA);
      const itemsA = track(
        runtime,
        'items-a',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        logA,
      );
      const countA = track(runtime, 'count-a', 0, logA);
      const recipeA = factories.createBoardRecipe!(scopeA, {
        props: {},
        bindings: { open: openA.signal, items: itemsA.signal, count: countA.signal },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      let errorA: string | null = null;
      let projectionA: ProjectionPage | null = null;
      try {
        projectionA = runtime.claimRecipe(scopeA, recipeA, host);
      } catch (caught) {
        errorA = caught instanceof Error ? caught.message : String(caught);
      }
      const subsA = runtime.runtimeProbe.snapshot();

      // Deliberately wrong consumer order: no dispose before the replacement.
      host.innerHTML = serverHtml;
      const sectionB = host.firstChild as Element;
      const logB: string[] = [];
      const openB = track(runtime, 'open-b', true, logB);
      const itemsB = track(
        runtime,
        'items-b',
        [
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ],
        logB,
      );
      const countB = track(runtime, 'count-b', 0, logB);
      const scopeB = new runtime.LifetimeScope();
      const recipeB = factories.createBoardRecipe!(scopeB, {
        props: {},
        bindings: { open: openB.signal, items: itemsB.signal, count: countB.signal },
        propsChanged: runtime.signal(0),
      });
      let errorB: string | null = null;
      let projectionB: ProjectionPage | null = null;
      try {
        projectionB = runtime.claimRecipe(scopeB, recipeB, host);
      } catch (caught) {
        errorB = caught instanceof Error ? caught.message : String(caught);
      }
      const subsAfterB = runtime.runtimeProbe.snapshot();
      projectionB?.dispose(false);
      const afterB = runtime.runtimeProbe.snapshot();
      projectionA?.dispose(false);
      const finalProbe = runtime.runtimeProbe.snapshot();
      return {
        errorA,
        errorB,
        subsA: subsA.subscriptions - subsA.unsubscribed,
        subsAfterB: subsAfterB.subscriptions - subsAfterB.unsubscribed,
        liveAfterB: afterB.subscriptions - afterB.unsubscribed,
        unsubscribedAfterB: afterB.unsubscribed,
        liveFinal: finalProbe.subscriptions - finalProbe.unsubscribed,
        sectionAConnected: document.contains(sectionA),
        sectionBConnected: document.contains(sectionB),
        hostFirstB: host.firstChild === sectionB,
      };
    }, html)) as {
      readonly errorA: string | null;
      readonly errorB: string | null;
      readonly subsA: number;
      readonly subsAfterB: number;
      readonly liveAfterB: number;
      readonly unsubscribedAfterB: number;
      readonly liveFinal: number;
      readonly sectionAConnected: boolean;
      readonly sectionBConnected: boolean;
      readonly hostFirstB: boolean;
    };

    // This is the recorded gap: there is no runtime host registry, so an
    // undisposed replacement is not auto-rejected. The consumer fixture above
    // shows the correct disposal-first flow; this test does not treat the leak
    // as acceptable behavior or as M08 exit evidence.
    expect(result.errorA).toBeNull();
    expect(result.errorB).toBeNull();
    expect(result.subsA).toBe(4);
    expect(result.subsAfterB).toBe(8);
    expect(result.liveAfterB).toBe(4);
    expect(result.unsubscribedAfterB).toBe(4);
    expect(result.liveFinal).toBe(0);
    expect(result.sectionAConnected).toBe(false);
    expect(result.sectionBConnected).toBe(true);
    expect(result.hostFirstB).toBe(true);
    console.log(
      `[M08-resource] no-registry subsA=${result.subsA} subsAfterB=${result.subsAfterB} ` +
        `liveAfterDisposeB=${result.liveAfterB} final=${result.liveFinal}`,
    );
    await page.close();
  }, 120_000);
});

describe('M08-4 two-region SSR -> parse -> claim', () => {
  test('two roots keep separate entry owners and exact per-dependency subscriptions', async () => {
    const html = renderPair();
    expect(html.match(/<!--oe:each-->/g)).toHaveLength(2);
    expect(html.match(/<section class="(?:left|right)">/g)).toHaveLength(2);
    const page = await newPage(TWO_REGION_FIXTURE);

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
      const texts = (root: ParentNode): string[] =>
        [...root.querySelectorAll('li')].map((li) => li.textContent);

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const leftSection = host.querySelector('section.left') as Element;
      const rightSection = host.querySelector('section.right') as Element;
      const leftUl = leftSection.querySelector('ul') as Element;
      const rightUl = rightSection.querySelector('ul') as Element;
      const leftLi = leftUl.querySelector('li') as Element;
      const rightLi = rightUl.querySelector('li') as Element;

      const log: string[] = [];
      const leftItems = track(runtime, 'leftItems', [{ id: 'a', label: 'A' }], log);
      const leftCount = track(runtime, 'leftCount', 0, log);
      const rightItems = track(runtime, 'rightItems', [{ id: 'b', label: 'B' }], log);
      const rightCount = track(runtime, 'rightCount', 0, log);

      const scope = new runtime.LifetimeScope();
      const recipe = factories.createPairRecipe!(scope, {
        props: {},
        bindings: {
          leftItems: leftItems.signal,
          leftCount: leftCount.signal,
          rightItems: rightItems.signal,
          rightCount: rightCount.signal,
        },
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
      const childOwners = instrumentChildOwners(runtime);
      const projection = runtime.claimRecipe(scope, recipe, host);
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();
      const claimProbe = runtime.runtimeProbe.snapshot();
      const claim = {
        mutations: [...mutations],
        probe: claimProbe,
        childOwners: childOwners.count,
        leftTexts: texts(leftUl),
        rightTexts: texts(rightUl),
        identity:
          host.querySelector('section.left') === leftSection &&
          host.querySelector('section.right') === rightSection &&
          leftSection.querySelector('ul') === leftUl &&
          rightSection.querySelector('ul') === rightUl &&
          leftUl.querySelector('li') === leftLi &&
          rightUl.querySelector('li') === rightLi,
        log: [...log],
        perDependency: [
          ['leftItems', leftItems.stats.opened],
          ['leftCount', leftCount.stats.opened],
          ['rightItems', rightItems.stats.opened],
          ['rightCount', rightCount.stats.opened],
        ] as const,
      };

      let before = runtime.runtimeProbe.snapshot();
      const childOwnersBeforeInsert = childOwners.count;
      leftItems.signal.value = [
        { id: 'a', label: 'A' },
        { id: 'a2', label: 'A2' },
      ];
      await flush();
      const afterInsert = runtime.runtimeProbe.snapshot();
      const leftInsert = {
        leftTexts: texts(leftUl),
        rightTexts: texts(rightUl),
        ownerDelta: childOwners.count - childOwnersBeforeInsert,
        subscriptionDelta: afterInsert.subscriptions - before.subscriptions,
        unsubscriptionDelta: afterInsert.unsubscribed - before.unsubscribed,
        rightSame: rightUl.querySelector('li') === rightLi,
      };

      before = runtime.runtimeProbe.snapshot();
      leftCount.signal.value = 9;
      await flush();
      const afterLeftCount = runtime.runtimeProbe.snapshot();
      const leftCountWrite = {
        leftTexts: texts(leftUl),
        rightTexts: texts(rightUl),
        subscriptionDelta: afterLeftCount.subscriptions - before.subscriptions,
      };

      before = runtime.runtimeProbe.snapshot();
      rightCount.signal.value = 8;
      await flush();
      const afterRightCount = runtime.runtimeProbe.snapshot();
      const rightCountWrite = {
        leftTexts: texts(leftUl),
        rightTexts: texts(rightUl),
        subscriptionDelta: afterRightCount.subscriptions - before.subscriptions,
      };

      before = runtime.runtimeProbe.snapshot();
      projection.dispose(false);
      const afterDispose = runtime.runtimeProbe.snapshot();
      const disposeFalse = {
        stillInHost: host.contains(leftSection) && host.contains(rightSection),
        leftTexts: texts(leftUl),
        rightTexts: texts(rightUl),
        unsubscribedDelta: afterDispose.unsubscribed - before.unsubscribed,
      };
      scope.dispose(false);
      return { claim, leftInsert, leftCountWrite, rightCountWrite, disposeFalse };
    }, html)) as TwoRegionResult;

    expect(result.claim.mutations).toEqual([]);
    expect(result.claim.probe).toMatchObject({
      owners: 1,
      projections: 1,
      rangeCleanups: 1,
      subscriptions: 4,
      unsubscribed: 0,
      disposed: 0,
    });
    expect(result.claim.childOwners).toBe(3);
    expect(result.claim.leftTexts).toEqual(['A: 0']);
    expect(result.claim.rightTexts).toEqual(['B: 0']);
    expect(result.claim.identity).toBe(true);
    expect([...result.claim.log].sort()).toEqual([
      'leftCount',
      'leftItems',
      'rightCount',
      'rightItems',
    ]);
    expect(result.claim.perDependency).toEqual([
      ['leftItems', 1],
      ['leftCount', 1],
      ['rightItems', 1],
      ['rightCount', 1],
    ]);

    expect(result.leftInsert.leftTexts).toEqual(['A: 0', 'A2: 0']);
    expect(result.leftInsert.rightTexts).toEqual(['B: 0']);
    expect(result.leftInsert.ownerDelta).toBe(1);
    expect(result.leftInsert.subscriptionDelta).toBe(1);
    expect(result.leftInsert.unsubscriptionDelta).toBe(0);
    expect(result.leftInsert.rightSame).toBe(true);

    expect(result.leftCountWrite.leftTexts).toEqual(['A: 9', 'A2: 9']);
    expect(result.leftCountWrite.rightTexts).toEqual(['B: 0']);
    expect(result.leftCountWrite.subscriptionDelta).toBe(0);

    expect(result.rightCountWrite.leftTexts).toEqual(['A: 9', 'A2: 9']);
    expect(result.rightCountWrite.rightTexts).toEqual(['B: 8']);
    expect(result.rightCountWrite.subscriptionDelta).toBe(0);

    expect(result.disposeFalse.stillInHost).toBe(true);
    expect(result.disposeFalse.leftTexts).toEqual(['A: 9', 'A2: 9']);
    expect(result.disposeFalse.rightTexts).toEqual(['B: 8']);
    expect(result.disposeFalse.unsubscribedDelta).toBe(5);
    console.log(
      `[M08-resource] two-region claim owners=${result.claim.probe.owners} subs=${result.claim.probe.subscriptions} ` +
        `insert Δowner=${result.leftInsert.ownerDelta} Δsub=${result.leftInsert.subscriptionDelta} ` +
        `disposeFalse Δunsub=${result.disposeFalse.unsubscribedDelta}`,
    );
    await page.close();
  }, 120_000);

  test('dispose(false) keeps both regions and dispose(true) removes both after a fresh claim', async () => {
    const html = renderPair();
    const page = await newPage(TWO_REGION_FIXTURE);

    const result = (await page.evaluate((serverHtml) => {
      const globals = window as unknown as PageGlobals;
      const runtime = globals.__oeRuntime;
      const factories = globals.__oeModule;
      const track = globals.__oeSignal;

      const claim = (
        host: HTMLElement,
        suffix: string,
      ): {
        projection: ProjectionPage;
        log: string[];
        probe: Probe;
      } => {
        const log: string[] = [];
        const leftItems = track(runtime, `leftItems-${suffix}`, [{ id: 'a', label: 'A' }], log);
        const leftCount = track(runtime, `leftCount-${suffix}`, 0, log);
        const rightItems = track(runtime, `rightItems-${suffix}`, [{ id: 'b', label: 'B' }], log);
        const rightCount = track(runtime, `rightCount-${suffix}`, 0, log);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createPairRecipe!(scope, {
          props: {},
          bindings: {
            leftItems: leftItems.signal,
            leftCount: leftCount.signal,
            rightItems: rightItems.signal,
            rightCount: rightCount.signal,
          },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.claimRecipe(scope, recipe, host);
        return { projection, log, probe: runtime.runtimeProbe.snapshot() };
      };

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const left = host.querySelector('section.left') as Element;
      const right = host.querySelector('section.right') as Element;
      runtime.runtimeProbe.reset();
      const first = claim(host, 'first');
      first.projection.dispose(false);
      const afterDefault = runtime.runtimeProbe.snapshot();
      const kept =
        host.contains(left) &&
        host.contains(right) &&
        host.querySelector('section.left') === left &&
        host.querySelector('section.right') === right;

      // A fresh owner reclaims the same parsed DOM; the first owner's range
      // cleanups were dropped with dispose(false), so the nodes are still here.
      const pending: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) pending.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      runtime.runtimeProbe.reset();
      const second = claim(host, 'second');
      for (const record of observer.takeRecords()) pending.push(record.type);
      observer.disconnect();
      const secondMutations = pending.length;
      const secondSameNodes =
        host.querySelector('section.left') === left &&
        host.querySelector('section.right') === right;
      const beforeDetach = runtime.runtimeProbe.snapshot();
      second.projection.dispose(true);
      const afterDetach = runtime.runtimeProbe.snapshot();
      return {
        firstSubscriptions: first.probe.subscriptions,
        firstLog: first.log,
        afterDefaultUnsubscribed: afterDefault.unsubscribed,
        kept,
        secondSubscriptions: second.probe.subscriptions,
        secondSameNodes,
        secondMutations,
        detachUnsubscribed: afterDetach.unsubscribed - beforeDetach.unsubscribed,
        hostChildrenAfterDetach: host.childNodes.length,
      };
    }, html)) as {
      readonly firstSubscriptions: number;
      readonly firstLog: readonly string[];
      readonly afterDefaultUnsubscribed: number;
      readonly kept: boolean;
      readonly secondSubscriptions: number;
      readonly secondSameNodes: boolean;
      readonly secondMutations: number;
      readonly detachUnsubscribed: number;
      readonly hostChildrenAfterDetach: number;
    };

    expect(result.firstSubscriptions).toBe(4);
    expect([...result.firstLog].sort()).toEqual([
      'leftCount-first',
      'leftItems-first',
      'rightCount-first',
      'rightItems-first',
    ]);
    expect(result.afterDefaultUnsubscribed).toBe(4);
    expect(result.kept).toBe(true);
    expect(result.secondSubscriptions).toBe(4);
    expect(result.secondSameNodes).toBe(true);
    expect(result.secondMutations).toBe(0);
    expect(result.detachUnsubscribed).toBe(4);
    expect(result.hostChildrenAfterDetach).toBe(0);
    console.log(
      `[M08-resource] two-region dispose false=${result.afterDefaultUnsubscribed} kept=${result.kept} ` +
        `true=${result.detachUnsubscribed} children=${result.hostChildrenAfterDetach}`,
    );
    await page.close();
  }, 120_000);
});
