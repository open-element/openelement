/**
 * M08 S2 acceptance lane — the authored M06 Board across the full
 * SSR → real-Chromium parse → claim → update → dispose chain.
 *
 * This file is deliberately separate from `generated-leaf.claim-list.*`: it is
 * one acceptance vertical for the same S2 authored Board, not a second list
 * contract suite. It records:
 *
 *   S  Node `__ssr` with one-shot request host bindings; no owner, scope,
 *      subscription, DOM cleanup or `connect`; exact S2 wire bytes.
 *   K  real Chromium parses those bytes; the generated claim adopts the parsed
 *      nodes, the equal seed has 0 claim-period mutations, DOM/focus/selection
 *      identity is preserved, and the claim's subscription/owner deltas are
 *      measured (not copied from an earlier run).
 *   U  private draft, sibling condition toggle, keyed reorder, same-key
 *      replacement, insert and delete; per-phase deltas, node identity, and
 *      marker movement.
 *   D  `dispose(false)` keeps borrowed DOM and closes every live subscription;
 *      a second claim does not double the accounting; `dispose(true)` removes
 *      the region. Negative claims open no subscription and never delete
 *      borrowed nodes.
 *
 * LOCAL Chromium 147.0.7727.15 only. This is not M13 and it is not an M08 exit:
 * the full TSX-18/TSX-30 rows, the source-located claim diagnostics and the
 * full claim-negative set remain open. The permitted seed state is the single
 * definition in `docs/architecture/m08-list-wire.md` §4.1: equal values are
 * clean, while a different dynamic value is an allowed activation write
 * recorded as non-clean (the `permitted difference` case below). This suite
 * uses the static contenteditable selection carrier. The packed Custom Element
 * proof records input value/focus/selection on the same authored Board.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { signal as nodeSignal } from '../../../element/src/internal/signal/framework.ts';
import { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';
import {
  BOARD_FIXTURE,
  BOARD_LOADED,
  ENTRY_LOCAL_SIGNAL,
  FILE,
  FOCUS_CARRIER,
  INPUT_CARRIER,
  ROW_PRIVATE_DRAFT,
  RUNTIME,
  S2_INITIAL,
  S2_SSR,
  SETUPSUITE_TIMEOUT,
  UNSUPPORTED_KEY,
  VOID_INPUT,
  compile,
  extractExportedFunction,
  newPage,
  probe,
  renderS2,
  requestHost,
  requestSignal,
  setupSuite,
  ssr,
  teardownSuite,
} from './generated-leaf.s2-ssr-claim-testlib.ts';
import type { BrowserBoardResult } from './generated-leaf.s2-ssr-claim-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 S2 acceptance — S: request-time SSR boundary', () => {
  const generated = BOARD_FIXTURE;
  const loaded = BOARD_LOADED;

  test('one-shot host bindings produce the exact S2 wire without owner/subscription/connect', () => {
    const open = requestSignal(true);
    const items = requestSignal(S2_INITIAL);
    const count = requestSignal(0);
    const request = requestHost({
      open: open.signal,
      items: items.signal,
      count: count.signal,
    });

    RUNTIME.runtimeProbe.reset();
    const html = ssr(loaded, 'Board')({}, request.host);
    const after = probe();

    expect(html).toBe(S2_SSR);
    expect(request.reads).toEqual({ count: 1, items: 1, open: 1 });
    expect(open.subscribes()).toBe(0);
    expect(items.subscribes()).toBe(0);
    expect(count.subscribes()).toBe(0);
    expect(request.connectCalls).toEqual([]);
    expect(after).toMatchObject({
      projections: 0,
      regions: 0,
      owners: 0,
      nodes: 0,
      rangeCleanups: 0,
      subscriptions: 0,
      unsubscribed: 0,
      lineageAccepted: 0,
      lineageRejected: 0,
      disposed: 0,
    });

    const body = extractExportedFunction(generated.module, 'Board__ssr');
    for (const forbidden of [
      'createRecipe(',
      'insertRecipe(',
      'claimRecipe(',
      'LifetimeScope',
      'bindSignalWrites(',
      'connect(',
      'subscribe(',
    ]) {
      expect(body, `SSR body must not contain ${forbidden}`).not.toContain(forbidden);
    }

    // The same request host is single-use. A second SSR needs a fresh host.
    expect(() => ssr(loaded, 'Board')({}, request.host)).toThrow(/one-shot/);
  });

  test('SSR evaluates the request state once per call and never retains it', () => {
    const first = requestHost({
      open: requestSignal(true).signal,
      items: requestSignal(S2_INITIAL).signal,
      count: requestSignal(0).signal,
    });
    const second = requestHost({
      open: requestSignal(false).signal,
      items: requestSignal([{ id: 'a', label: 'A' }]).signal,
      count: requestSignal(2).signal,
    });

    expect(ssr(loaded, 'Board')({}, first.host)).toBe(S2_SSR);
    expect(ssr(loaded, 'Board')({}, second.host)).toBe(
      `<section><!--oe:when--><em class="off">closed</em><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->2<!--oe:/t:1--></li><!--oe:/each--></ul>${FOCUS_CARRIER}${INPUT_CARRIER}</section>`,
    );
    expect(first.reads).toEqual({ count: 1, items: 1, open: 1 });
    expect(second.reads).toEqual({ count: 1, items: 1, open: 1 });
  });

  test('gap: an entry-local signal is refused by the frontend (not an admitted private-draft path)', () => {
    const front = compileFunctionModule(ENTRY_LOCAL_SIGNAL, FILE, {
      importClassifier: CLASSIFIER,
    });
    expect(front.diagnostics.map((item) => item.code)).toContain('OEC9042');
    expect(front.module).toBeNull();
  });

  test('gap: an unsupported object key is rejected by SSR before any string is returned', () => {
    const unsupported = compile(UNSUPPORTED_KEY);
    const items = requestSignal([{ id: {}, label: 'A' }]);
    const request = requestHost({ items: items.signal });
    let caught: { readonly code?: string; readonly message?: string } | null = null;
    try {
      ssr(unsupported.loaded, 'UnsupportedObject')({}, request.host);
    } catch (error) {
      caught = error as { readonly code?: string; readonly message?: string };
    }
    expect(caught?.code).toBe('OEIR_LEAF_UNSUPPORTED_KEY');
    expect(caught?.message).toContain('list key must be');
    expect(items.subscribes()).toBe(0);
    expect(request.reads).toEqual({ items: 1 });
    expect(request.connectCalls).toEqual([]);
  });

  test('gap: a Row component with a private draft inside a list entry is refused', () => {
    const front = compileFunctionModule(ROW_PRIVATE_DRAFT, FILE, {
      importClassifier: CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const generated = generateLeafModule(front.module!);
    expect(generated.module).toBeNull();
    expect(generated.diagnostics.map((item) => item.code)).toContain(
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    );
  });

  test('a standalone void input recipe remains claimable', () => {
    const input = compile(VOID_INPUT);
    const factory = input.loaded.createInputFocusRecipe;
    expect(typeof factory).toBe('function');
    const scope = new LifetimeScope();
    const recipe = (factory as (owner: unknown, host: unknown) => Record<string, unknown>)(scope, {
      bindings: {},
      propsChanged: nodeSignal(0),
    });
    expect('claim' in recipe).toBe(true);
    scope.dispose(false);
  });
});

describe('M08 S2 acceptance — K/U/D: real Chromium claim, update and dispose', () => {
  test('equal seed, private draft, keyed reorder, same-key replacement, insert/delete, dispose modes', async () => {
    const generated = BOARD_FIXTURE;
    const html = renderS2();
    const page = await newPage(generated);

    const result = (await page.evaluate(async (serverHtml) => {
      interface Runtime {
        readonly claimRecipe: (
          owner: unknown,
          recipe: unknown,
          parent: Node,
        ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
        readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
        readonly signal: <T>(value: T) => { value: T };
        readonly runtimeProbe: {
          reset(): void;
          snapshot(): {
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
          };
        };
      }
      interface Factories {
        readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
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
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
      const probe = (): Probe => runtime.runtimeProbe.snapshot();
      const delta = (before: Probe, after: Probe): Probe => ({
        projections: after.projections - before.projections,
        regions: after.regions - before.regions,
        owners: after.owners - before.owners,
        nodes: after.nodes - before.nodes,
        rangeCleanups: after.rangeCleanups - before.rangeCleanups,
        subscriptions: after.subscriptions - before.subscriptions,
        unsubscribed: after.unsubscribed - before.unsubscribed,
        lineageAccepted: after.lineageAccepted - before.lineageAccepted,
        lineageRejected: after.lineageRejected - before.lineageRejected,
        disposed: after.disposed - before.disposed,
      });
      const flush = async (): Promise<void> => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      };
      const collect = (observer: MutationObserver, pending: readonly string[]): string[] => {
        const out = [...pending];
        for (const record of observer.takeRecords()) out.push(record.type);
        return out;
      };
      const comments = (root: ParentNode): string[] => {
        const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
        const found: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push((node as Comment).nodeValue ?? '');
        }
        return found;
      };
      const sameNodes = (before: readonly Node[], after: readonly Node[]): boolean =>
        before.length === after.length && before.every((node, index) => node === after[index]);
      const sameNodeLists = (
        before: readonly (readonly Node[])[],
        after: readonly (readonly Node[])[],
      ): boolean =>
        before.length === after.length &&
        before.every((nodes, index) => {
          const next = after[index];
          return next !== undefined && sameNodes(nodes, next);
        });

      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const section = host.firstChild as Element;
      const ul = section.querySelector('ul') as Element;
      const draftEl = section.querySelector('#draft') as HTMLElement;
      const branch = section.querySelector('p.on') as Element;
      const lis = [...ul.querySelectorAll('li')];
      const serverTexts = lis.map((li) => li.textContent);
      const sectionNodes = [...section.childNodes];
      const ulNodes = [...ul.childNodes];
      const liNodes = lis.map((li) => [...li.childNodes]);
      const draftText = draftEl.firstChild as Text;

      draftEl.focus();
      const range = document.createRange();
      range.setStart(draftText, 1);
      range.setEnd(draftText, 4);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      const focusBefore = document.activeElement === draftEl;
      const selectionBefore =
        selection?.anchorNode === draftText &&
        selection.anchorOffset === 1 &&
        selection.focusOffset === 4;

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
      const projection = runtime.claimRecipe(scope, recipe, host);
      const claimMutations = collect(observer, pending.splice(0));
      const claimProbe = probe();
      const afterClaimLis = [...ul.querySelectorAll('li')];
      const claim = {
        mutations: claimMutations,
        probe: claimProbe,
        focusPreserved:
          focusBefore &&
          selectionBefore &&
          document.activeElement === draftEl &&
          selection?.anchorNode === draftText &&
          selection.anchorOffset === 1 &&
          selection.focusOffset === 4,
        selectionPreserved:
          selection?.anchorNode === draftText &&
          selection.anchorOffset === 1 &&
          selection.focusOffset === 4,
        nodeIdentity:
          host.firstChild === section &&
          sameNodes(sectionNodes, [...section.childNodes]) &&
          section.querySelector('ul') === ul &&
          sameNodes(ulNodes, [...ul.childNodes]) &&
          sameNodeLists(
            liNodes,
            afterClaimLis.map((li) => [...li.childNodes]),
          ),
        branchIdentity: section.querySelector('p.on') === branch,
        draftIdentity:
          section.querySelector('#draft') === draftEl && draftEl.firstChild === draftText,
        classification: {
          structure: 'equal',
          values: serverTexts.every((text, index) => text === afterClaimLis[index]?.textContent)
            ? 'equal'
            : 'different',
          clean: claimMutations.length === 0,
        },
      };

      let before = probe();
      count.value = 9;
      await flush();
      const draft = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        liSame: afterClaimLis.every((li, index) => [...ul.querySelectorAll('li')][index] === li),
        texts: [...ul.querySelectorAll('li')].map((li) => li.textContent),
      };

      before = probe();
      items.value = [
        { id: 'c', label: 'C' },
        { id: 'a', label: 'A' },
      ];
      await flush();
      const reordered = [...ul.querySelectorAll('li')];
      const reorder = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        sameObjects: reordered[0] === lis[1] && reordered[1] === lis[0],
        texts: reordered.map((li) => li.textContent),
        markers: comments(ul),
      };

      before = probe();
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const replaced = [...ul.querySelectorAll('li')];
      const replacement = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        sameObjects: replaced[0] === lis[0] && replaced[1] === lis[1],
        texts: replaced.map((li) => li.textContent),
      };

      before = probe();
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'b', label: 'B' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const inserted = [...ul.querySelectorAll('li')];
      const insert = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        kept: inserted[0] === lis[0] && inserted[2] === lis[1],
        count: inserted.length,
        texts: inserted.map((li) => li.textContent),
      };

      before = probe();
      items.value = [
        { id: 'a', label: 'A2' },
        { id: 'c', label: 'C' },
      ];
      await flush();
      const removed = [...ul.querySelectorAll('li')];
      const remove = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        kept: removed[0] === lis[0] && removed[1] === lis[1],
        count: removed.length,
        texts: removed.map((li) => li.textContent),
      };

      before = probe();
      open.value = false;
      await flush();
      const toggle = {
        mutations: collect(observer, pending.splice(0)),
        probe: delta(before, probe()),
        branchReplaced:
          section.querySelector('p.on') === null && section.querySelector('em.off') !== null,
        sectionSame: host.firstChild === section,
        listSame: section.querySelector('ul') === ul,
        draftSame: section.querySelector('#draft') === draftEl,
      };

      const liveBefore = probe().subscriptions - probe().unsubscribed;
      const beforeDispose = probe();
      projection.dispose(false);
      const defaultDelta = delta(beforeDispose, probe());
      const detachedStillThere = host.contains(section);
      projection.dispose(true);
      const stillThereAfterNoopDetach = host.contains(section);

      // A fresh claim of the same server bytes must account from zero, not add
      // a second copy of the disposed projection's subscriptions.
      open.value = true;
      items.value = [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ];
      count.value = 0;
      host.innerHTML = serverHtml;
      const section2 = host.firstChild as Element;
      const ul2 = section2.querySelector('ul') as Element;
      const draft2 = section2.querySelector('#draft') as HTMLElement;
      const draftText2 = draft2.firstChild as Text;
      draft2.focus();
      const range2 = document.createRange();
      range2.setStart(draftText2, 1);
      range2.setEnd(draftText2, 4);
      selection?.removeAllRanges();
      selection?.addRange(range2);
      const lis2 = [...ul2.querySelectorAll('li')];
      const pending2: string[] = [];
      const observer2 = new MutationObserver((records) => {
        for (const record of records) pending2.push(record.type);
      });
      observer2.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      runtime.runtimeProbe.reset();
      const scope2 = new runtime.LifetimeScope();
      const recipe2 = factories.createBoardRecipe(scope2, {
        props: {},
        bindings: { open, items, count },
        propsChanged: runtime.signal(0),
      });
      const projection2 = runtime.claimRecipe(scope2, recipe2, host);
      const reclaimMutations = collect(observer2, pending2.splice(0));
      const reclaimProbe = probe();
      const reclaim = {
        probe: reclaimProbe,
        mutations: reclaimMutations,
        identity:
          host.firstChild === section2 &&
          section2.querySelector('ul') === ul2 &&
          [...ul2.querySelectorAll('li')].every((li, index) => li === lis2[index]) &&
          draft2.firstChild === draftText2,
      };
      observer2.disconnect();

      const beforeDetach = probe();
      projection2.dispose(true);
      const detachDelta = delta(beforeDetach, probe());
      const childrenAfterDetach = host.childNodes.length;
      observer.disconnect();

      return {
        claim,
        draft,
        reorder,
        replacement,
        insert,
        remove,
        toggle,
        dispose: {
          liveBefore,
          defaultDelta,
          detachedStillThere: detachedStillThere && stillThereAfterNoopDetach,
          reclaimProbe,
          reclaimMutations,
          reclaimIdentity: reclaim.identity,
          detachDelta,
          childrenAfterDetach,
        },
      };
    }, html)) as BrowserBoardResult;

    expect(result.claim.mutations).toEqual([]);
    expect(result.claim.probe).toMatchObject({
      owners: 1,
      projections: 1,
      regions: 1,
      rangeCleanups: 1,
      unsubscribed: 0,
      disposed: 0,
    });
    const claimSubscriptions = result.claim.probe.subscriptions;
    expect(claimSubscriptions).toBeGreaterThanOrEqual(2);
    expect(result.claim.focusPreserved).toBe(true);
    expect(result.claim.selectionPreserved).toBe(true);
    expect(result.claim.nodeIdentity).toBe(true);
    expect(result.claim.branchIdentity).toBe(true);
    expect(result.claim.draftIdentity).toBe(true);
    // Explicit permitted-seed classification for the equal case: the SSR text
    // values equal the post-claim values and the claim made no DOM mutation.
    expect(result.claim.classification).toEqual({
      structure: 'equal',
      values: 'equal',
      clean: true,
    });

    expect(result.draft.mutations).toEqual(['characterData', 'characterData']);
    expect(result.draft.probe).toEqual({
      projections: 0,
      regions: 0,
      owners: 0,
      nodes: 0,
      rangeCleanups: 0,
      subscriptions: 0,
      unsubscribed: 0,
      lineageAccepted: 0,
      lineageRejected: 0,
      disposed: 0,
    });
    expect(result.draft.liSame).toBe(true);
    expect(result.draft.texts).toEqual(['A: 9', 'C: 9']);

    expect(result.reorder.probe.subscriptions).toBe(0);
    expect(result.reorder.probe.unsubscribed).toBe(0);
    expect(result.reorder.probe.owners).toBe(0);
    expect(result.reorder.mutations).toContain('childList');
    expect(result.reorder.mutations).not.toContain('characterData');
    expect(result.reorder.sameObjects).toBe(true);
    expect(result.reorder.texts).toEqual(['C: 9', 'A: 9']);
    // The list-level wire is anchor + one key per entry + end, in moved order.
    // Text pairs live inside each li; they are not list-level markers.
    expect(
      result.reorder.markers.filter(
        (marker) => marker === 'oe:each' || marker === 'oe:/each' || marker.startsWith('oe:k:'),
      ),
    ).toEqual(['oe:each', 'oe:k:s:63', 'oe:k:s:61', 'oe:/each']);

    expect(result.replacement.probe.subscriptions).toBe(0);
    expect(result.replacement.probe.unsubscribed).toBe(0);
    expect(result.replacement.sameObjects).toBe(true);
    expect(result.replacement.texts).toEqual(['A2: 9', 'C: 9']);

    expect(result.insert.probe.subscriptions).toBe(1);
    expect(result.insert.probe.unsubscribed).toBe(0);
    expect(result.insert.kept).toBe(true);
    expect(result.insert.count).toBe(3);
    expect(result.insert.texts).toEqual(['A2: 9', 'B: 9', 'C: 9']);

    expect(result.remove.probe.subscriptions).toBe(0);
    expect(result.remove.probe.unsubscribed).toBe(1);
    expect(result.remove.kept).toBe(true);
    expect(result.remove.count).toBe(2);
    expect(result.remove.texts).toEqual(['A2: 9', 'C: 9']);

    expect(result.toggle.probe.subscriptions).toBe(0);
    expect(result.toggle.probe.unsubscribed).toBe(0);
    expect(result.toggle.branchReplaced).toBe(true);
    expect(result.toggle.sectionSame).toBe(true);
    expect(result.toggle.listSame).toBe(true);
    expect(result.toggle.draftSame).toBe(true);

    for (const phase of [
      result.draft,
      result.reorder,
      result.replacement,
      result.insert,
      result.remove,
      result.toggle,
    ]) {
      expect(phase.probe.owners).toBe(0);
      expect(phase.probe.projections).toBe(0);
      expect(phase.probe.disposed).toBe(0);
    }

    expect(result.dispose.liveBefore).toBe(claimSubscriptions);
    expect(result.dispose.defaultDelta).toMatchObject({
      subscriptions: 0,
      unsubscribed: claimSubscriptions,
      disposed: 1,
    });
    expect(result.dispose.detachedStillThere).toBe(true);
    expect(result.dispose.reclaimMutations).toEqual([]);
    expect(result.dispose.reclaimProbe).toMatchObject({
      owners: 1,
      projections: 1,
      subscriptions: claimSubscriptions,
      unsubscribed: 0,
      disposed: 0,
    });
    expect(result.dispose.reclaimProbe.subscriptions).not.toBe(claimSubscriptions * 2);
    expect(result.dispose.reclaimIdentity).toBe(true);
    expect(result.dispose.detachDelta).toMatchObject({
      subscriptions: 0,
      unsubscribed: claimSubscriptions,
      disposed: 1,
    });
    expect(result.dispose.childrenAfterDetach).toBe(0);

    console.log(
      `[M08-S2] claim subs=${result.claim.probe.subscriptions} owners=${result.claim.probe.owners} projections=${result.claim.probe.projections} rangeCleanups=${result.claim.probe.rangeCleanups}; ` +
        `draft Δsubs=${result.draft.probe.subscriptions} Δowners=${result.draft.probe.owners}; ` +
        `reorder Δsubs=${result.reorder.probe.subscriptions} Δowners=${result.reorder.probe.owners}; ` +
        `replace Δsubs=${result.replacement.probe.subscriptions} Δowners=${result.replacement.probe.owners}; ` +
        `insert Δsubs=${result.insert.probe.subscriptions} Δowners=${result.insert.probe.owners}; ` +
        `remove Δsubs=${result.remove.probe.subscriptions} Δunsub=${result.remove.probe.unsubscribed}; ` +
        `dispose(false) Δunsub=${result.dispose.defaultDelta.unsubscribed}; reclaim subs=${result.dispose.reclaimProbe.subscriptions} owners=${result.dispose.reclaimProbe.owners}; ` +
        `dispose(true) Δunsub=${result.dispose.detachDelta.unsubscribed} children=${result.dispose.childrenAfterDetach}`,
    );

    await page.close();
  }, 120_000);
});
