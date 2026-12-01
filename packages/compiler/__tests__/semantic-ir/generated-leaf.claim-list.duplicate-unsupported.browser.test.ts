/**
 * M08 list — duplicate-key reclaim/reorder, unsupported post-claim update and
 * unkeyed/static-directory claims (real Chromium, LOCAL).
 *
 * Split from `generated-leaf.claim-list.browser.test.ts` (Alpha18 wave 3b):
 * the describe area keeps its original name and the four tests are moved
 * verbatim, so the registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.claim-list-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  SETUPSUITE_TIMEOUT,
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
  test('a claim-inserted duplicate survives dispose(false) and a fresh reclaim', async () => {
    const generated = await prepare();
    const singleHtml = ssr(generated.loaded, 'Keyed')(
      {},
      { bindings: { items: { value: [{ id: 'a', label: 'A' }] } } },
    );
    const result = (await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const markers = (): string[] => {
        const walker = document.createTreeWalker(ul, NodeFilter.SHOW_COMMENT);
        const found: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push((node as Comment).nodeValue ?? '');
        }
        return found;
      };
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'a', label: 'A2' },
      ]);
      const recipeFor = (scope: unknown) =>
        factories.createKeyedRecipe!(scope, {
          props: {},
          bindings: { items },
          propsChanged: runtime.signal(0),
        });
      const firstScope = new runtime.LifetimeScope();
      const firstClaim = runtime.claimRecipe(firstScope, recipeFor(firstScope), host);
      const firstLis = [...ul.querySelectorAll('li')];
      const firstMarkers = markers();
      const firstTexts = firstLis.map((li) => li.textContent);
      firstClaim.dispose(false);

      const reclaimScope = new runtime.LifetimeScope();
      runtime.runtimeProbe.reset();
      let error: string | null = null;
      let reclaim: { dispose(detach?: boolean): void } | null = null;
      try {
        reclaim = runtime.claimRecipe(reclaimScope, recipeFor(reclaimScope), host);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      const reclaimLis = [...ul.querySelectorAll('li')];
      const probe = runtime.runtimeProbe.snapshot();
      const result = {
        error,
        firstMarkers,
        reclaimMarkers: markers(),
        firstTexts,
        texts: reclaimLis.map((li) => li.textContent),
        sameObjects: reclaimLis.every((li, index) => li === firstLis[index]),
        subscriptions: probe.subscriptions,
      };
      reclaim?.dispose(true);
      return result;
    }, singleHtml)) as {
      error: string | null;
      firstMarkers: string[];
      reclaimMarkers: string[];
      firstTexts: string[];
      texts: string[];
      sameObjects: boolean;
      subscriptions: number;
    };

    expect(result.error).toBeNull();
    expect(result.subscriptions).toBe(1);
    expect(result.sameObjects).toBe(true);
    expect(result.firstTexts).toEqual(['A', 'A2']);
    expect(result.texts).toEqual(['A', 'A2']);
    expect(result.firstMarkers).toEqual([
      'oe:each',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    expect(result.reclaimMarkers).toEqual(result.firstMarkers);
    await page.close();
  });
  test('duplicate groups keep occurrence order across a cross-key reorder', async () => {
    const generated = await prepare();
    const reorderHtml = ssr(generated.loaded, 'Keyed')(
      {},
      {
        bindings: {
          items: {
            value: [
              { id: 'a', label: 'A' },
              { id: 'a', label: 'A2' },
              { id: 'c', label: 'C' },
            ],
          },
        },
      },
    );
    const result = (await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const markers = (): string[] => {
        const walker = document.createTreeWalker(ul, NodeFilter.SHOW_COMMENT);
        const found: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push((node as Comment).nodeValue ?? '');
        }
        return found;
      };
      const wireLis = [...ul.querySelectorAll('li')];
      const items = runtime.signal([
        { id: 'c', label: 'C' },
        { id: 'a', label: 'A' },
        { id: 'a', label: 'A2' },
      ]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createKeyedRecipe!(scope, {
        props: {},
        bindings: { items },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      let error: string | null = null;
      let projection: { dispose(detach?: boolean): void } | null = null;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      const reordered = [...ul.querySelectorAll('li')];
      const probe = runtime.runtimeProbe.snapshot();
      const result = {
        error,
        sameObjects:
          reordered[0] === wireLis[2] && reordered[1] === wireLis[0] && reordered[2] === wireLis[1],
        texts: reordered.map((li) => li.textContent),
        markers: markers(),
        subscriptions: probe.subscriptions,
      };
      projection?.dispose(true);
      return result;
    }, reorderHtml)) as {
      error: string | null;
      sameObjects: boolean;
      texts: string[];
      markers: string[];
      subscriptions: number;
    };

    expect(result.error).toBeNull();
    expect(result.subscriptions).toBe(1);
    expect(result.sameObjects).toBe(true);
    expect(result.texts).toEqual(['C', 'A', 'A2']);
    expect(result.markers).toEqual([
      'oe:each',
      'oe:k:s:63',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    await page.close();
  });
  test('an unsupported post-claim update fails closed before mutation and recovers', async () => {
    const generated = await prepare();
    const html = ssr(generated.loaded, 'Keyed')(
      {},
      {
        bindings: {
          items: {
            value: [
              { id: 'a', label: 'A' },
              { id: 'c', label: 'C' },
            ],
          },
        },
      },
    );

    const result = (await page.evaluate((serverHtml) => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createKeyedRecipe!(scope, {
        props: {},
        bindings: { items },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      const projection = runtime.claimRecipe(scope, recipe, host);
      const claimedLis = [...ul.querySelectorAll('li')];
      const claimedNodes = [...ul.childNodes];
      const claimedHtml = ul.innerHTML;
      const claimedMarkers = [...ul.childNodes]
        .filter((node) => node.nodeType === 8)
        .map((node) => (node as Comment).nodeValue);
      const beforeFailure = runtime.runtimeProbe.snapshot();

      let updateError: string | null = null;
      let updateCode: string | null = null;
      try {
        items.value = [{ id: {}, label: 'X' }];
        updateError = 'NO_THROW';
      } catch (caught) {
        const value = caught as { code?: string; message?: string };
        updateError = value.message ?? String(caught);
        updateCode = value.code ?? null;
      }
      const afterFailureNodes = [...ul.childNodes];
      const afterFailureHtml = ul.innerHTML;
      const afterFailureMarkers = [...ul.childNodes]
        .filter((node) => node.nodeType === 8)
        .map((node) => (node as Comment).nodeValue);
      const afterFailure = runtime.runtimeProbe.snapshot();

      let recoveryError: string | null = null;
      try {
        items.value = [
          { id: 'a', label: 'A2' },
          { id: 'c', label: 'C2' },
        ];
      } catch (caught) {
        recoveryError = caught instanceof Error ? caught.message : String(caught);
      }
      const recoveredLis = [...ul.querySelectorAll('li')];
      const afterRecovery = runtime.runtimeProbe.snapshot();
      const recovery = {
        error: recoveryError,
        sameObjects: recoveredLis.every((li, index) => li === claimedLis[index]),
        texts: recoveredLis.map((li) => li.textContent),
        markers: [...ul.childNodes]
          .filter((node) => node.nodeType === 8)
          .map((node) => (node as Comment).nodeValue),
        subscriptions: afterRecovery.subscriptions,
      };
      projection.dispose(true);
      return {
        claimedHtml,
        claimedMarkers,
        updateError,
        updateCode,
        domSame:
          afterFailureHtml === claimedHtml &&
          afterFailureNodes.length === claimedNodes.length &&
          afterFailureNodes.every((node, index) => node === claimedNodes[index]),
        markersSame:
          afterFailureMarkers.length === claimedMarkers.length &&
          afterFailureMarkers.every((marker, index) => marker === claimedMarkers[index]),
        subscriptionsSame:
          afterFailure.subscriptions === beforeFailure.subscriptions &&
          afterFailure.unsubscribed === beforeFailure.unsubscribed,
        afterFailureMarkerText: afterFailureMarkers.join(','),
        recovery,
      };
    }, html)) as {
      claimedHtml: string;
      claimedMarkers: string[];
      updateError: string | null;
      updateCode: string | null;
      domSame: boolean;
      markersSame: boolean;
      subscriptionsSame: boolean;
      afterFailureMarkerText: string;
      recovery: {
        error: string | null;
        sameObjects: boolean;
        texts: string[];
        markers: string[];
        subscriptions: number;
      };
    };

    expect(result.updateError).toContain('list key must be');
    expect(result.updateCode).toBe('OEIR_LEAF_UNSUPPORTED_KEY');
    expect(result.domSame).toBe(true);
    expect(result.markersSame).toBe(true);
    expect(result.afterFailureMarkerText).not.toContain('u');
    expect(result.subscriptionsSame).toBe(true);
    expect(result.recovery.error).toBeNull();
    expect(result.recovery.sameObjects).toBe(true);
    expect(result.recovery.texts).toEqual(['A2', 'C2']);
    expect(result.recovery.markers).toEqual(['oe:each', 'oe:k:s:61', 'oe:k:s:63', 'oe:/each']);
    expect(result.recovery.subscriptions).toBe(1);
    await page.close();
  });
  test('unkeyed positional and entry static-directory claims are real-DOM round trips', async () => {
    const generated = await prepare();
    const unkeyedHtml = ssr(generated.loaded, 'Unkeyed')(
      {},
      { bindings: { items: { value: ['a', 'b'] } } },
    );
    const directoryHtml = ssr(generated.loaded, 'DirectoryEntry')(
      {},
      { bindings: { items: { value: [{ id: 'a' }, { id: 'c' }] } } },
    );

    const result = (await page.evaluate(
      async ({ unkeyedHtml, directoryHtml }) => {
        const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        const markers = (root: ParentNode): string[] => {
          const doc = (root as Node).ownerDocument ?? document;
          const walker = doc.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
          const found: string[] = [];
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push((node as Comment).nodeValue ?? '');
          }
          return found;
        };
        const flush = async (): Promise<void> => {
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        };

        const claim = (html: string, factoryName: string, value: unknown[]) => {
          host.innerHTML = html;
          const ul = host.firstChild as Element;
          const lis = [...ul.querySelectorAll('li')];
          const leaves = [...ul.querySelectorAll('b, i')];
          const items = runtime.signal(value);
          const scope = new runtime.LifetimeScope();
          const recipe = factories[factoryName]!(scope, {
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
          let error: string | null = null;
          let projection: { dispose(detach?: boolean): void } | null = null;
          try {
            projection = runtime.claimRecipe(scope, recipe, host);
          } catch (caught) {
            error = caught instanceof Error ? caught.message : String(caught);
          }
          for (const record of observer.takeRecords()) mutations.push(record.type);
          observer.disconnect();
          const probe = runtime.runtimeProbe.snapshot();
          return {
            ul,
            items,
            lis,
            leaves,
            projection,
            error,
            mutations,
            subscriptions: probe.subscriptions,
            markers: markers(host),
            after: [...ul.querySelectorAll('li')],
          };
        };

        const unkeyed = claim(unkeyedHtml, 'createUnkeyedRecipe', ['a', 'b']);
        const unkeyedClaim = {
          error: unkeyed.error,
          mutations: unkeyed.mutations,
          subscriptions: unkeyed.subscriptions,
          markers: unkeyed.markers,
          sameObjects: unkeyed.after.every((li, index) => li === unkeyed.lis[index]),
        };
        unkeyed.items.value = ['a', 'b', 'c'];
        await flush();
        const expanded = {
          texts: [...unkeyed.ul.querySelectorAll('li')].map((li) => li.textContent),
          markers: markers(host),
          kept: [...unkeyed.ul.querySelectorAll('li')]
            .slice(0, 2)
            .every((li, index) => li === unkeyed.lis[index]),
        };
        unkeyed.items.value = ['a'];
        await flush();
        const shrunk = {
          texts: [...unkeyed.ul.querySelectorAll('li')].map((li) => li.textContent),
          markers: markers(host),
          kept: (unkeyed.ul.querySelector('li') as Element) === unkeyed.lis[0],
        };
        const unkeyedUpdate = { expanded, shrunk };

        const directory = claim(directoryHtml, 'createDirectoryEntryRecipe', [
          { id: 'a' },
          { id: 'c' },
        ]);
        const directoryClaim = {
          error: directory.error,
          mutations: directory.mutations,
          subscriptions: directory.subscriptions,
          markers: directory.markers,
          sameObjects: directory.after.every((li, index) => li === directory.lis[index]),
          leavesSame: [...directory.ul.querySelectorAll('b, i')].every(
            (leaf, index) => leaf === directory.leaves[index],
          ),
          texts: directory.after.map((li) => li.textContent),
        };
        directory.items.value = [{ id: 'c' }, { id: 'a' }];
        await flush();
        const reordered = [...directory.ul.querySelectorAll('li')];
        const directoryUpdate = {
          order: reordered.map((li) => li.textContent),
          sameObjects: reordered[0] === directory.lis[1] && reordered[1] === directory.lis[0],
          markers: markers(host),
        };
        unkeyed.projection?.dispose(true);
        directory.projection?.dispose(true);
        return {
          unkeyedClaim,
          unkeyedUpdate,
          directoryClaim,
          directoryUpdate,
        };
      },
      { unkeyedHtml, directoryHtml },
    )) as {
      unkeyedClaim: {
        error: string | null;
        mutations: string[];
        subscriptions: number;
        markers: string[];
        sameObjects: boolean;
      };
      unkeyedUpdate: {
        expanded: { texts: string[]; markers: string[]; kept: boolean };
        shrunk: { texts: string[]; markers: string[]; kept: boolean };
      };
      directoryClaim: {
        error: string | null;
        mutations: string[];
        subscriptions: number;
        markers: string[];
        sameObjects: boolean;
        leavesSame: boolean;
        texts: string[];
      };
      directoryUpdate: { order: string[]; sameObjects: boolean; markers: string[] };
    };

    // Unkeyed equal seed: positional markers, no claim-period mutation.
    expect(result.unkeyedClaim.error).toBeNull();
    expect(result.unkeyedClaim.mutations).toEqual([]);
    expect(result.unkeyedClaim.subscriptions).toBe(1);
    expect(result.unkeyedClaim.markers).toEqual([
      'oe:each',
      'oe:k:n:0',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:n:1',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    expect(result.unkeyedClaim.sameObjects).toBe(true);

    // Unkeyed update inserts index 2 and shrink-to-one keeps index 0's entry.
    expect(result.unkeyedUpdate.expanded.texts).toEqual(['a', 'b', 'c']);
    expect(result.unkeyedUpdate.expanded.markers).toEqual([
      'oe:each',
      'oe:k:n:0',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:n:1',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:n:2',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    expect(result.unkeyedUpdate.expanded.kept).toBe(true);
    expect(result.unkeyedUpdate.shrunk.texts).toEqual(['a']);
    expect(result.unkeyedUpdate.shrunk.markers).toEqual([
      'oe:each',
      'oe:k:n:0',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    expect(result.unkeyedUpdate.shrunk.kept).toBe(true);

    // An entry whose children are a static sibling directory carries the range
    // pair inside every entry, and the claim adopts the same leaf nodes.
    expect(result.directoryClaim.error).toBeNull();
    expect(result.directoryClaim.mutations).toEqual([]);
    expect(result.directoryClaim.subscriptions).toBe(1);
    expect(result.directoryClaim.sameObjects).toBe(true);
    expect(result.directoryClaim.leavesSame).toBe(true);
    expect(result.directoryClaim.texts).toEqual(['xy', 'xy']);
    expect(result.directoryClaim.markers).toEqual([
      'oe:each',
      'oe:k:s:61',
      'oe:r:0',
      'oe:/r:0',
      'oe:r:1',
      'oe:/r:1',
      'oe:k:s:63',
      'oe:r:0',
      'oe:/r:0',
      'oe:r:1',
      'oe:/r:1',
      'oe:/each',
    ]);

    // Reorder moves the same li nodes and their whole static directory ranges.
    expect(result.directoryUpdate.sameObjects).toBe(true);
    expect(result.directoryUpdate.order).toEqual(['xy', 'xy']);
    expect(result.directoryUpdate.markers).toEqual([
      'oe:each',
      'oe:k:s:63',
      'oe:r:0',
      'oe:/r:0',
      'oe:r:1',
      'oe:/r:1',
      'oe:k:s:61',
      'oe:r:0',
      'oe:/r:0',
      'oe:r:1',
      'oe:/r:1',
      'oe:/each',
    ]);
    await page.close();
  });
});
