/**
 * M08 list — same-key replacement, shared cursor, mismatch containment and
 * post-dispose duplicate claim (real Chromium, LOCAL).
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
import type { PageModule, Probe, RuntimePage } from './generated-leaf.claim-list-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 list — Chromium claim, update and dispose', () => {
  test('same-key replacement at claim and a duplicate client key: adopt once, insert the rest', async () => {
    const generated = await prepare();
    const serverItems = {
      value: [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ],
    };
    const serverHtml = ssr(generated.loaded, 'Keyed')({}, { bindings: { items: serverItems } });
    const singleHtml = ssr(generated.loaded, 'Keyed')(
      {},
      { bindings: { items: { value: [{ id: 'a', label: 'A' }] } } },
    );

    const result = (await page.evaluate(
      ({ serverHtml, singleHtml }) => {
        const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;

        const claimWith = (html: string, clientItems: unknown[]) => {
          host.innerHTML = html;
          const ul = host.firstChild as Element;
          const lis = [...ul.querySelectorAll('li')];
          const items = runtime.signal(clientItems);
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
          let error: string | null = null;
          try {
            runtime.claimRecipe(scope, recipe, host);
          } catch (caught) {
            error = caught instanceof Error ? caught.message : String(caught);
          }
          for (const record of observer.takeRecords()) mutations.push(record.type);
          observer.disconnect();
          const after = [...ul.querySelectorAll('li')];
          return {
            error,
            sameObjects: after.every((li, index) => li === lis[index]),
            texts: after.map((li) => li.textContent),
            markers: [...ul.childNodes]
              .filter((node) => node.nodeType === 8)
              .map((node) => (node as Comment).nodeValue),
            mutations: [...mutations],
            probe: runtime.runtimeProbe.snapshot() as unknown as Probe,
          };
        };

        const sameKey = claimWith(serverHtml, [
          { id: 'a', label: 'A2' },
          { id: 'c', label: 'C' },
        ]);

        // Server [a]; client [a,a]: the first occurrence adopts the wire entry,
        // the duplicate inserts (mount's used-set semantics).
        const duplicateClient = claimWith(singleHtml, [
          { id: 'a', label: 'A' },
          { id: 'a', label: 'A2' },
        ]);
        return { sameKey, duplicateClient };
      },
      { serverHtml, singleHtml },
    )) as {
      sameKey: {
        error: string | null;
        sameObjects: boolean;
        texts: string[];
        markers: string[];
        mutations: string[];
        probe: Probe;
      };
      duplicateClient: {
        error: string | null;
        sameObjects: boolean;
        texts: string[];
        markers: string[];
        mutations: string[];
        probe: Probe;
      };
    };

    expect(result.sameKey.error).toBeNull();
    expect(result.sameKey.sameObjects).toBe(true);
    expect(result.sameKey.texts).toEqual(['A2', 'C']);
    // Same-key replacement is a text write, not a structural claim mutation.
    expect(result.sameKey.mutations).toEqual(['characterData']);
    expect(result.sameKey.probe.subscriptions).toBe(1);

    expect(result.duplicateClient.error).toBeNull();
    // The first li is the adopted wire node; the duplicate key inserts a second.
    expect(result.duplicateClient.sameObjects).toBe(false);
    expect(result.duplicateClient.texts).toEqual(['A', 'A2']);
    expect(result.duplicateClient.markers).toEqual([
      'oe:each',
      'oe:k:s:61',
      'oe:k:s:61',
      'oe:/each',
    ]);
    expect(result.duplicateClient.mutations).toContain('childList');
    expect(result.duplicateClient.probe.subscriptions).toBe(1);
    await page.close();
  });
  test('shared cursor: list structure verifies before the activation queue opens anything', async () => {
    await prepare();

    const result = (await page.evaluate(() => {
      const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
      const makeHost = () => {
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        const items = runtime.signal([
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ]);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createPanelRecipe!(scope, {
          props: {},
          bindings: { items },
          propsChanged: runtime.signal(0),
        });
        runtime.insertRecipe(scope, recipe, host);
        return { host, items };
      };

      // Equal seed on mount-produced DOM: shared cursor, 0 mutations.
      const equal = makeHost();
      const equalScope = new runtime.LifetimeScope();
      const equalRecipe = factories.createPanelRecipe!(equalScope, {
        props: {},
        bindings: { items: equal.items },
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(equal.host, { subtree: true, childList: true, characterData: true });
      runtime.runtimeProbe.reset();
      let equalError: string | null = null;
      try {
        runtime.claimRecipe(equalScope, equalRecipe, equal.host);
      } catch (caught) {
        equalError = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();
      const equalProbe = runtime.runtimeProbe.snapshot() as unknown as Probe;

      // Extra sibling after the root: the root check must fire before the list
      // activation queue runs, so no items subscription is opened and no DOM
      // mutation happens.
      const late = makeHost();
      late.host.appendChild(document.createElement('i'));
      const lateScope = new runtime.LifetimeScope();
      const lateRecipe = factories.createPanelRecipe!(lateScope, {
        props: {},
        bindings: { items: late.items },
        propsChanged: runtime.signal(0),
      });
      const lateMutations: string[] = [];
      const lateObserver = new MutationObserver((records) => {
        for (const record of records) lateMutations.push(record.type);
      });
      lateObserver.observe(late.host, { subtree: true, childList: true, characterData: true });
      const before = [...late.host.childNodes];
      runtime.runtimeProbe.reset();
      let lateError: string | null = null;
      try {
        runtime.claimRecipe(lateScope, lateRecipe, late.host);
      } catch (caught) {
        lateError = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of lateObserver.takeRecords()) lateMutations.push(record.type);
      lateObserver.disconnect();
      const lateProbe = runtime.runtimeProbe.snapshot() as unknown as Probe;
      const after = [...late.host.childNodes];
      return {
        equalError,
        equalMutations: [...mutations],
        equalProbe,
        lateError,
        lateMutations,
        lateProbe,
        lateDomSame:
          before.length === after.length && before.every((node, index) => node === after[index]),
      };
    })) as {
      equalError: string | null;
      equalMutations: string[];
      equalProbe: Probe;
      lateError: string | null;
      lateMutations: string[];
      lateProbe: Probe;
      lateDomSame: boolean;
    };

    expect(result.equalError).toBeNull();
    expect(result.equalMutations).toEqual([]);
    expect(result.equalProbe.subscriptions).toBe(1);
    expect(result.lateError).toContain('extra node at /');
    expect(result.lateMutations).toEqual([]);
    expect(result.lateProbe).toMatchObject({
      subscriptions: 0,
      unsubscribed: 0,
      projections: 0,
      nodes: 0,
      rangeCleanups: 0,
    });
    expect(result.lateDomSame).toBe(true);
    await page.close();
  });
  test('mismatches: wire-more, duplicate wire and mount `u` leave borrowed DOM and open nothing', async () => {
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
      const snapshot = (): { nodes: Node[]; html: string } => ({
        nodes: [...host.firstChild!.childNodes],
        html: host.innerHTML,
      });

      const runMismatch = (
        source: string,
        clientItems: unknown[],
      ): {
        error: string | null;
        code: string | null;
        same: boolean;
        subscriptions: number;
        unsubscribed: number;
      } => {
        host.innerHTML = source;
        const beforeHtml = host.innerHTML;
        const before = snapshot();
        const items = runtime.signal(clientItems);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createKeyedRecipe!(scope, {
          props: {},
          bindings: { items },
          propsChanged: runtime.signal(0),
        });
        runtime.runtimeProbe.reset();
        let error: string | null = null;
        let code: string | null = null;
        try {
          runtime.claimRecipe(scope, recipe, host);
          error = 'NO_THROW';
          code = 'NO_THROW';
        } catch (caught) {
          const value = caught as { code?: string; message?: string };
          error = value.message ?? String(caught);
          code = value.code ?? null;
        }
        const after = snapshot();
        const probe = runtime.runtimeProbe.snapshot();
        return {
          error,
          code,
          same:
            after.html === beforeHtml &&
            after.nodes.every((node, index) => node === before.nodes[index]),
          subscriptions: probe.subscriptions,
          unsubscribed: probe.unsubscribed,
        };
      };

      // wire [a,c] vs client [a]: wire-more would require deleting borrowed DOM.
      const wireMore = runMismatch(serverHtml, [{ id: 'a', label: 'A' }]);

      // Duplicate wire key with a single client occurrence: the extra borrowed
      // identity has no client item, so multiplicity is over the client count.
      const duplicateHtml = serverHtml.replace('<!--oe:k:s:63-->', '<!--oe:k:s:61-->');
      const duplicate = runMismatch(duplicateHtml, [{ id: 'a', label: 'A' }]);

      // Mount with an object key writes the mount-only `u` marker; claim rejects.
      host.innerHTML = '<div></div>';
      const container = host.firstChild as Element;
      const objectItems = runtime.signal([{ id: 'a', label: 'A' }]);
      const mountScope = new runtime.LifetimeScope();
      const mountRecipe = factories.createUnsupportedRecipe!(mountScope, {
        props: {},
        bindings: { items: objectItems },
        propsChanged: runtime.signal(0),
      });
      runtime.insertRecipe(mountScope, mountRecipe, container);
      const mountedHtml = container.innerHTML;
      const claimScope = new runtime.LifetimeScope();
      const claimRecipe = factories.createUnsupportedRecipe!(claimScope, {
        props: {},
        bindings: { items: objectItems },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      let unsupported: { error: string | null; code: string | null };
      const nodesBefore = [...container.childNodes];
      try {
        runtime.claimRecipe(claimScope, claimRecipe, container);
        unsupported = { error: 'NO_THROW', code: 'NO_THROW' };
      } catch (caught) {
        const value = caught as { code?: string; message?: string };
        unsupported = { error: value.message ?? String(caught), code: value.code ?? null };
      }
      const unsupportedProbe = runtime.runtimeProbe.snapshot();

      // A matching claim on the same wire succeeds after the failed rollback:
      // no owner/subscription is leaked by the failed attempt.
      host.innerHTML = serverHtml;
      const retryItems = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ]);
      const retryScope = new runtime.LifetimeScope();
      const retryRecipe = factories.createKeyedRecipe!(retryScope, {
        props: {},
        bindings: { items: retryItems },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      let retryError: string | null = null;
      try {
        runtime.claimRecipe(retryScope, retryRecipe, host);
      } catch (caught) {
        retryError = caught instanceof Error ? caught.message : String(caught);
      }
      const retryProbe = runtime.runtimeProbe.snapshot() as unknown as Probe;
      return {
        wireMore,
        duplicate,
        unsupported,
        mountedHtml,
        unsupportedMarker: nodesBefore
          .filter((node) => node.nodeType === 8)
          .map((node) => (node as Comment).nodeValue),
        unsupportedDomSame: [...container.childNodes].every(
          (node, index) => node === nodesBefore[index],
        ),
        unsupportedProbe: {
          subscriptions: unsupportedProbe.subscriptions,
          unsubscribed: unsupportedProbe.unsubscribed,
        },
        retryError,
        retrySubscriptions: retryProbe.subscriptions,
      };
    }, html)) as {
      wireMore: {
        error: string | null;
        code: string | null;
        same: boolean;
        subscriptions: number;
        unsubscribed: number;
      };
      duplicate: {
        error: string | null;
        code: string | null;
        same: boolean;
        subscriptions: number;
        unsubscribed: number;
      };
      unsupported: { error: string | null; code: string | null };
      mountedHtml: string;
      unsupportedMarker: string[];
      unsupportedDomSame: boolean;
      unsupportedProbe: { subscriptions: number; unsubscribed: number };
      retryError: string | null;
      retrySubscriptions: number;
    };

    expect(result.wireMore.error).toContain('server entry key has no client item');
    expect(result.wireMore.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.wireMore.same).toBe(true);
    expect(result.wireMore.subscriptions).toBe(0);
    expect(result.wireMore.unsubscribed).toBe(0);

    expect(result.duplicate.error).toContain('server entry key s:61 occurs 2 times, client has 1');
    expect(result.duplicate.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.duplicate.same).toBe(true);
    expect(result.duplicate.subscriptions).toBe(0);
    expect(result.duplicate.unsubscribed).toBe(0);

    expect(result.mountedHtml).toContain('<!--oe:k:u-->');
    expect(result.unsupported.error).toContain('unsupported entry key kind');
    expect(result.unsupported.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.unsupportedDomSame).toBe(true);
    expect(result.unsupportedProbe).toEqual({ subscriptions: 0, unsubscribed: 0 });

    expect(result.retryError).toBeNull();
    expect(result.retrySubscriptions).toBe(1);
    await page.close();
  });
  test('a mount tree with duplicate keys claims after dispose(false)', async () => {
    await prepare();
    const serverItems = [
      { id: 'a', label: 'A' },
      { id: 'a', label: 'A2' },
    ];
    const result = (await page.evaluate(
      ({ items: initialItems }) => {
        const runtime = (window as unknown as { __oeRuntime: RuntimePage }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: PageModule }).__oeModule;
        document.body.innerHTML = '<div id="container"></div>';
        const container = document.getElementById('container') as HTMLElement;
        const markers = (root: ParentNode): string[] => {
          const doc = (root as Node).ownerDocument ?? document;
          const walker = doc.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
          const found: string[] = [];
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push((node as Comment).nodeValue ?? '');
          }
          return found;
        };
        const items = runtime.signal(initialItems);
        const recipeFor = (scope: unknown) =>
          factories.createKeyedRecipe!(scope, {
            props: {},
            bindings: { items },
            propsChanged: runtime.signal(0),
          });
        const mountScope = new runtime.LifetimeScope();
        const mountProjection = runtime.insertRecipe(mountScope, recipeFor(mountScope), container);
        const mountedLis = [...container.querySelectorAll('li')];
        const mountedMarkers = markers(container);
        mountProjection.dispose(false);

        const claimScope = new runtime.LifetimeScope();
        runtime.runtimeProbe.reset();
        let error: string | null = null;
        let projection: { dispose(detach?: boolean): void } | null = null;
        try {
          projection = runtime.claimRecipe(claimScope, recipeFor(claimScope), container);
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        }
        const claimedLis = [...container.querySelectorAll('li')];
        const probe = runtime.runtimeProbe.snapshot();
        const result = {
          error,
          sameObjects: claimedLis.every((li, index) => li === mountedLis[index]),
          texts: claimedLis.map((li) => li.textContent),
          mountedMarkers,
          claimedMarkers: markers(container),
          subscriptions: probe.subscriptions,
        };
        projection?.dispose(true);
        return result;
      },
      { items: serverItems },
    )) as {
      error: string | null;
      sameObjects: boolean;
      texts: string[];
      mountedMarkers: string[];
      claimedMarkers: string[];
      subscriptions: number;
    };

    expect(result.error).toBeNull();
    expect(result.subscriptions).toBe(1);
    expect(result.sameObjects).toBe(true);
    expect(result.texts).toEqual(['A', 'A2']);
    expect(result.mountedMarkers).toEqual([
      'oe:each',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:k:s:61',
      'oe:t:0',
      'oe:/t:0',
      'oe:/each',
    ]);
    expect(result.claimedMarkers).toEqual(result.mountedMarkers);
    await page.close();
  });
});
