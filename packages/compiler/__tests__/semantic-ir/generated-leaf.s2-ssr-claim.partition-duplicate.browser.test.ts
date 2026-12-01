/**
 * M08 S2 acceptance — unsupported keys, permitted difference and duplicate
 * reconnect in real Chromium (LOCAL).
 *
 * Split from `generated-leaf.s2-ssr-claim.browser.test.ts` (Alpha18 wave 3b):
 * the four tests are moved verbatim under their original describe names, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.s2-ssr-claim-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  BOARD_FIXTURE,
  S2_INITIAL,
  SETUPSUITE_TIMEOUT,
  UNSUPPORTED_KEY,
  compile,
  newPage,
  renderS2,
  setupSuite,
  teardownSuite,
} from './generated-leaf.s2-ssr-claim-testlib.ts';
import type {
  BrowserProbe,
  UnsupportedMountResult,
} from './generated-leaf.s2-ssr-claim-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 S2 acceptance — unsupported keys', () => {
  test('mount writes oe:k:u and the claim rejects it without deleting borrowed DOM', async () => {
    const generated = compile(UNSUPPORTED_KEY);
    const page = await newPage(generated);
    const result = (await page.evaluate(() => {
      interface Runtime {
        readonly insertRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { dispose(detach?: boolean): void };
        readonly claimRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { dispose(detach?: boolean): void };
        readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
        readonly signal: <T>(value: T) => { value: T };
        readonly runtimeProbe: { reset(): void; snapshot(): Probe };
      }
      interface Probe {
        projections: number;
        regions: number;
        owners: number;
        nodes: number;
        rangeCleanups: number;
        subscriptions: number;
        unsubscribed: number;
        lineageAccepted: number;
        lineageRejected: number;
        disposed: number;
      }
      interface Factories {
        readonly createUnsupportedObjectRecipe: (owner: unknown, host: unknown) => unknown;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
      const comments = (root: ParentNode): string[] => {
        const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
        const found: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push((node as Comment).nodeValue ?? '');
        }
        return found;
      };
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      const items = runtime.signal([{ id: {}, label: 'A' }]);
      const hostRecord = {
        props: {},
        bindings: { items },
        propsChanged: runtime.signal(0),
      };
      const mountScope = new runtime.LifetimeScope();
      const mounted = runtime.insertRecipe(
        mountScope,
        factories.createUnsupportedObjectRecipe(mountScope, hostRecord),
        host,
      );
      const mountedHtml = host.innerHTML;
      const mountedMarkers = comments(host);
      const mountedUl = host.firstChild as Element;
      const mountedNodes = [...mountedUl.childNodes];
      mounted.dispose(false);

      const claimScope = new runtime.LifetimeScope();
      const claimRecipe = factories.createUnsupportedObjectRecipe(claimScope, hostRecord);
      runtime.runtimeProbe.reset();
      let error: string | null = null;
      let code: string | null = null;
      try {
        runtime.claimRecipe(claimScope, claimRecipe, host);
        error = 'NO_THROW';
        code = 'NO_THROW';
      } catch (caught) {
        const failure = caught as { readonly code?: string; readonly message?: string };
        error = failure.message ?? String(caught);
        code = failure.code ?? null;
      }
      const probe = runtime.runtimeProbe.snapshot();
      const claimedMarkers = comments(host);
      const domSame =
        host.firstChild === mountedUl &&
        mountedHtml === host.innerHTML &&
        mountedNodes.every((node, index) => node === mountedUl.childNodes[index]);
      claimScope.dispose(false);
      return {
        mountedHtml,
        mountedMarkers,
        error,
        code,
        probe,
        domSame,
        claimedMarkers,
      };
    })) as UnsupportedMountResult;

    expect(result.mountedHtml).toContain('<!--oe:k:u-->');
    expect(result.mountedMarkers).toContain('oe:k:u');
    expect(result.error).toContain('unsupported entry key kind');
    expect(result.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.probe).toMatchObject({
      subscriptions: 0,
      unsubscribed: 0,
    });
    expect(result.domSame).toBe(true);
    expect(result.claimedMarkers).toEqual(result.mountedMarkers);
    await page.close();
  }, 120_000);

  test('a claimed-list update to an unsupported key fails before mutation and recovers', async () => {
    const page = await newPage(BOARD_FIXTURE);
    const html = renderS2();
    const result = (await page.evaluate(async (serverHtml) => {
      interface Runtime {
        readonly claimRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { dispose(detach?: boolean): void };
        readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
        readonly signal: <T>(value: T) => { value: T };
        readonly runtimeProbe: { reset(): void; snapshot(): Probe };
      }
      interface Probe {
        projections: number;
        regions: number;
        owners: number;
        nodes: number;
        rangeCleanups: number;
        subscriptions: number;
        unsubscribed: number;
        lineageAccepted: number;
        lineageRejected: number;
        disposed: number;
      }
      interface Factories {
        readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
      const comments = (root: ParentNode): string[] => {
        const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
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
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const ul = host.firstChild as Element;
      const lis = [...ul.querySelectorAll('li')];
      const open = runtime.signal(true);
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ]);
      const count = runtime.signal(0);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe(scope, {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      });
      runtime.runtimeProbe.reset();
      const projection = runtime.claimRecipe(scope, recipe, host);
      const claimedHtml = ul.innerHTML;
      const claimedNodes = [...ul.childNodes];
      const claimedMarkers = comments(ul);
      const beforeFailure = runtime.runtimeProbe.snapshot();

      let updateError: string | null = null;
      let updateCode: string | null = null;
      try {
        items.value = [{ id: {}, label: 'X' }];
        updateError = 'NO_THROW';
        updateCode = 'NO_THROW';
      } catch (caught) {
        const failure = caught as { readonly code?: string; readonly message?: string };
        updateError = failure.message ?? String(caught);
        updateCode = failure.code ?? null;
      }
      await flush();
      const afterFailure = runtime.runtimeProbe.snapshot();
      const afterFailureNodes = [...ul.childNodes];
      const afterFailureHtml = ul.innerHTML;
      const afterFailureMarkers = comments(ul);
      const failure = {
        error: updateError,
        code: updateCode,
        domSame:
          afterFailureHtml === claimedHtml &&
          claimedNodes.length === afterFailureNodes.length &&
          claimedNodes.every((node, index) => node === afterFailureNodes[index]),
        markersSame:
          afterFailureMarkers.length === claimedMarkers.length &&
          afterFailureMarkers.every((marker, index) => marker === claimedMarkers[index]),
        noUnsupportedMarker: !afterFailureMarkers.includes('oe:k:u'),
        subscriptionsSame:
          afterFailure.subscriptions === beforeFailure.subscriptions &&
          afterFailure.unsubscribed === beforeFailure.unsubscribed,
      };

      items.value = [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const recoveredLis = [...ul.querySelectorAll('li')];
      const recovered = {
        texts: recoveredLis.map((li) => li.textContent),
        sameObjects: recoveredLis[0] === lis[0] && recoveredLis[1] === lis[1],
        subscriptions: runtime.runtimeProbe.snapshot().subscriptions,
      };
      projection.dispose(true);
      scope.dispose(false);
      return { failure, recovered };
    }, html)) as {
      readonly failure: {
        readonly error: string | null;
        readonly code: string | null;
        readonly domSame: boolean;
        readonly markersSame: boolean;
        readonly noUnsupportedMarker: boolean;
        readonly subscriptionsSame: boolean;
      };
      readonly recovered: {
        readonly texts: readonly string[];
        readonly sameObjects: boolean;
        readonly subscriptions: number;
      };
    };

    expect(result.failure.error).toContain('list key must be');
    expect(result.failure.code).toBe('OEIR_LEAF_UNSUPPORTED_KEY');
    expect(result.failure.domSame).toBe(true);
    expect(result.failure.markersSame).toBe(true);
    expect(result.failure.noUnsupportedMarker).toBe(true);
    expect(result.failure.subscriptionsSame).toBe(true);
    expect(result.recovered.texts).toEqual(['A: 0', 'C: 0']);
    expect(result.recovered.sameObjects).toBe(true);
    expect(result.recovered.subscriptions).toBe(result.recovered.texts.length + 2);
    await page.close();
  }, 120_000);
});

describe('M08 S2 acceptance — permitted difference', () => {
  test('a different dynamic value keeps the structure, writes, and is classified non-clean', async () => {
    const page = await newPage(BOARD_FIXTURE);
    const html = renderS2(S2_INITIAL, true, 0);
    const result = (await page.evaluate(async (serverHtml) => {
      interface Runtime {
        readonly claimRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { dispose(detach?: boolean): void };
        readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
        readonly signal: <T>(value: T) => { value: T };
        readonly runtimeProbe: { reset(): void; snapshot(): Probe };
      }
      interface Probe {
        projections: number;
        regions: number;
        owners: number;
        nodes: number;
        rangeCleanups: number;
        subscriptions: number;
        unsubscribed: number;
        lineageAccepted: number;
        lineageRejected: number;
        disposed: number;
      }
      interface Factories {
        readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
      const flush = async (): Promise<void> => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      };
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const section = host.firstChild as Element;
      const ul = section.querySelector('ul') as Element;
      const seededLis = [...ul.querySelectorAll('li')];
      const serverTexts = seededLis.map((li) => li.textContent);
      const open = runtime.signal(true);
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ]);
      // The server seed was produced with count=0; the client starts at 7.
      const count = runtime.signal(7);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createBoardRecipe(scope, {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      });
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
      let error: string | null = null;
      let projection: { dispose(detach?: boolean): void } | null = null;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      await flush();
      for (const record of observer.takeRecords()) pending.push(record.type);
      observer.disconnect();
      const claimedLis = [...ul.querySelectorAll('li')];
      const claimedTexts = claimedLis.map((li) => li.textContent);
      const probe = runtime.runtimeProbe.snapshot();
      const classification = {
        structure:
          error === null && claimedLis.every((li, index) => li === seededLis[index])
            ? 'equal'
            : 'different',
        values: serverTexts.every((text, index) => text === claimedTexts[index])
          ? 'equal'
          : 'different',
        clean: pending.length === 0,
      };
      projection?.dispose(true);
      scope.dispose(false);
      return { error, mutations: [...pending], texts: claimedTexts, classification, probe };
    }, html)) as {
      readonly error: string | null;
      readonly mutations: readonly string[];
      readonly texts: readonly (string | null)[];
      readonly classification: {
        readonly structure: string;
        readonly values: string;
        readonly clean: boolean;
      };
      readonly probe: BrowserProbe;
    };

    expect(result.error).toBeNull();
    expect(result.mutations.filter((type) => type === 'characterData')).toHaveLength(2);
    expect(result.texts).toEqual(['A: 7', 'C: 7']);
    expect(result.probe.subscriptions).toBe(result.texts.length + 2);
    // Explicit permitted-seed classification: the list structure is equal but
    // the dynamic values differ, so the activation write is allowed and the
    // result is non-clean. This is not a missing reject/strict gate.
    expect(result.classification).toEqual({
      structure: 'equal',
      values: 'different',
      clean: false,
    });
    await page.close();
  }, 120_000);
});

describe('M08 S2 acceptance — duplicate reconnect', () => {
  test('a claim-inserted duplicate survives dispose(false) and a fresh reclaim without double accounting', async () => {
    const page = await newPage(BOARD_FIXTURE);
    const html = renderS2([{ id: 'a', label: 'A' }], true, 0);
    const result = (await page.evaluate((serverHtml) => {
      interface Runtime {
        readonly claimRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { dispose(detach?: boolean): void };
        readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
        readonly signal: <T>(value: T) => { value: T };
        readonly runtimeProbe: { reset(): void; snapshot(): Probe };
      }
      interface Probe {
        projections: number;
        regions: number;
        owners: number;
        nodes: number;
        rangeCleanups: number;
        subscriptions: number;
        unsubscribed: number;
        lineageAccepted: number;
        lineageRejected: number;
        disposed: number;
      }
      interface Factories {
        readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
      const comments = (root: ParentNode): string[] => {
        const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
        const found: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push((node as Comment).nodeValue ?? '');
        }
        return found;
      };
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const section = host.firstChild as Element;
      const ul = section.querySelector('ul') as Element;
      const open = runtime.signal(true);
      const items = runtime.signal([
        { id: 'a', label: 'A' },
        { id: 'a', label: 'A2' },
      ]);
      const count = runtime.signal(0);
      const hostRecord = {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      };
      runtime.runtimeProbe.reset();
      const firstScope = new runtime.LifetimeScope();
      const first = runtime.claimRecipe(
        firstScope,
        factories.createBoardRecipe(firstScope, hostRecord),
        host,
      );
      const firstLis = [...ul.querySelectorAll('li')];
      const firstMarkers = comments(ul).filter(
        (marker) => marker === 'oe:each' || marker === 'oe:/each' || marker.startsWith('oe:k:'),
      );
      const firstProbe = runtime.runtimeProbe.snapshot();
      first.dispose(false);
      const afterDefault = runtime.runtimeProbe.snapshot();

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
      const secondScope = new runtime.LifetimeScope();
      const second = runtime.claimRecipe(
        secondScope,
        factories.createBoardRecipe(secondScope, hostRecord),
        host,
      );
      for (const record of observer.takeRecords()) pending.push(record.type);
      observer.disconnect();
      const secondLis = [...ul.querySelectorAll('li')];
      const secondMarkers = comments(ul).filter(
        (marker) => marker === 'oe:each' || marker === 'oe:/each' || marker.startsWith('oe:k:'),
      );
      const secondProbe = runtime.runtimeProbe.snapshot();
      const identity =
        host.firstChild === section &&
        section.querySelector('ul') === ul &&
        secondLis.length === 2 &&
        secondLis[0] === firstLis[0] &&
        secondLis[1] === firstLis[1];
      const texts = secondLis.map((li) => li.textContent);
      second.dispose(true);
      firstScope.dispose(false);
      secondScope.dispose(false);
      return {
        firstMarkers,
        secondMarkers,
        afterDefault,
        identity,
        texts,
        mutations: [...pending],
        firstProbe,
        secondProbe,
        childrenAfterDetach: host.childNodes.length,
      };
    }, html)) as {
      readonly firstMarkers: readonly string[];
      readonly secondMarkers: readonly string[];
      readonly afterDefault: BrowserProbe;
      readonly identity: boolean;
      readonly texts: readonly string[];
      readonly mutations: readonly string[];
      readonly firstProbe: BrowserProbe;
      readonly secondProbe: BrowserProbe;
      readonly childrenAfterDetach: number;
    };

    expect(result.firstMarkers).toEqual(['oe:each', 'oe:k:s:61', 'oe:k:s:61', 'oe:/each']);
    expect(result.texts).toEqual(['A: 0', 'A2: 0']);
    expect(result.identity).toBe(true);
    expect(result.mutations).toEqual([]);
    expect(result.afterDefault.unsubscribed).toBe(result.firstProbe.subscriptions);
    expect(result.secondProbe).toMatchObject({
      owners: 1,
      projections: 1,
      unsubscribed: 0,
    });
    expect(result.secondProbe.subscriptions).toBe(result.firstProbe.subscriptions);
    expect(result.secondProbe.subscriptions).not.toBe(result.firstProbe.subscriptions * 2);
    expect(result.secondMarkers).toEqual(result.firstMarkers);
    expect(result.childrenAfterDetach).toBe(0);
    console.log(
      `[M08-S2] duplicate reconnect subs=${result.firstProbe.subscriptions}->${result.secondProbe.subscriptions} ` +
        `owners=${result.secondProbe.owners} unsubscribed=${result.secondProbe.unsubscribed} mutations=${result.mutations.length}`,
    );
    await page.close();
  }, 120_000);
});
