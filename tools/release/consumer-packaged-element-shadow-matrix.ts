/**
 * consumer-packaged-element-shadow-matrix.ts — the per-engine packed shadow
 * island browser matrix of the packed-Element consumer proof
 * (tools/release/consumer-packaged-element.ts).
 *
 * M12-S3 + M12-S2: packed shadow generated island — SSR bytes -> browser parse
 * -> claim -> keyed list/condition updates. The observer and the pre-activation
 * input are installed by the inline classic script, so both happen before the
 * deferred module runs. The claim, the update minimality, the no-leak
 * teardown/reconnect and the subscription accounting are asserted here; the
 * seeded/corrupted claim negative is its own stage module behind the call.
 */

import { strict as assert } from 'node:assert/strict';
import { chromium, firefox, webkit } from '@playwright/test';
import { provePackedBoard } from './consumer-packaged-element-board-proof.ts';
import { assertPackedShadowMismatch } from './consumer-packaged-element-shadow-mismatch.ts';

/** The staged facts the matrix reads (see consumer-packaged-element-shadow-leg.ts). */
export interface PackedShadowBrowserContext {
  serverOrigin: string;
  serverHostHtml: string;
  shadowMapEvidence: { matchingSegments: number; totalSegments: number };
}

/** See the file header; runs the packed shadow matrix in chromium/firefox/webkit. */
export async function provePackedShadowBrowsers(ctx: PackedShadowBrowserContext): Promise<void> {
  const { serverOrigin, serverHostHtml, shadowMapEvidence } = ctx;
  for (const type of [chromium, firefox, webkit]) {
    const shadowBrowser = await type.launch({ headless: true });
    try {
      const page = await shadowBrowser.newPage();
      const boardProof = await provePackedBoard(page, serverOrigin);
      console.log(`PASS ${type.name()} ${shadowBrowser.version()} (packed): ${boardProof}`);
      const response = await page.goto(`${serverOrigin}/shadow-s3`);
      const responseText = await response!.text();
      assert(
        responseText.includes(serverHostHtml as string),
        'served packed S3 page must carry the server SSR bytes verbatim',
      );
      await page.waitForFunction(
        () =>
          document.querySelector('proof-shadow')?.shadowRoot?.querySelector('#shadow-title')
            ?.textContent === 'server title',
      );
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const evidence = await page.evaluate(() => {
        const s3 = (
          window as unknown as {
            __s3: {
              records: Array<{ type: string; added: Node[]; removed: Node[] }>;
              preHost: string;
              preShadow: string;
              typed: string;
              input: HTMLInputElement;
              reset: () => void;
              initialList: HTMLLIElement[];
              initialChildren: Node[];
            };
          }
        ).__s3;
        const host = document.querySelector('proof-shadow')!;
        const shadow = host.shadowRoot!;
        const list = shadow.querySelector('#shadow-list')!;
        const initialList = [...list.querySelectorAll('li')];
        s3.initialList = initialList;
        s3.initialChildren = [...list.childNodes];
        return {
          claimMutations: s3.records.length,
          mutationTypes: [...new Set(s3.records.map((record) => record.type))],
          preHost: s3.preHost,
          preShadow: s3.preShadow,
          postHost: host.outerHTML,
          postShadow: shadow.innerHTML,
          typed: s3.typed,
          sameInput: shadow.querySelector('#shadow-field') === s3.input,
          focus: shadow.activeElement === s3.input,
          selection: [s3.input.selectionStart, s3.input.selectionEnd],
          inputValue: (shadow.querySelector('#shadow-field') as HTMLInputElement).value,
          title: shadow.querySelector('#shadow-title')?.textContent,
          count: shadow.querySelector('#shadow-count')?.textContent,
          condition: shadow.querySelector('#shadow-condition')?.textContent,
          listTexts: initialList.map((item) => item.textContent),
          listKeys: initialList.map((item) => item.getAttribute('data-key')),
          defined: typeof customElements.get('proof-shadow'),
          probe: (window as unknown as { __oeProbe?: { snapshot: () => unknown } }).__oeProbe
            ? (window as unknown as { __oeProbe: { snapshot: () => unknown } }).__oeProbe.snapshot()
            : null,
        };
      });
      // DSD parsing moves the `<template shadowrootmode>` into host.shadowRoot,
      // so `host.outerHTML` alone cannot carry it. Reconstruct the serialized DSD
      // from the parsed host open tag + the parsed shadow content and compare it
      // to the server bytes: the claim must not have changed either half.
      const parsedDsa = `${evidence.postHost.slice(
        0,
        -'</proof-shadow>'.length,
      )}<template shadowrootmode="open">${evidence.preShadow}</template></proof-shadow>`;
      assert.strictEqual(
        parsedDsa,
        serverHostHtml,
        'parsed host+shadow byte-equal to server SSR bytes',
      );
      assert.strictEqual(evidence.title, 'server title', 'SSR title reached the claimed DOM');
      assert.strictEqual(evidence.count, '2', 'SSR count reached the claimed DOM');
      assert.strictEqual(evidence.condition, 'open', 'SSR condition reached the claimed DOM');
      assert.deepStrictEqual(
        evidence.listTexts,
        ['A', 'B', 'C'],
        'SSR keyed list reached the claimed DOM in order',
      );
      assert.deepStrictEqual(evidence.listKeys, ['a', 'b', 'c']);
      assert.strictEqual(evidence.defined, 'function', 'packed generated class registered');
      assert.strictEqual(
        evidence.claimMutations,
        0,
        `claim-period mutations must be 0, saw ${evidence.mutationTypes.join(',')}`,
      );
      assert.strictEqual(evidence.postHost, evidence.preHost, 'claim kept the host bytes');
      assert.strictEqual(evidence.postShadow, evidence.preShadow, 'claim kept the shadow bytes');
      assert.strictEqual(evidence.typed, 'typed before activation');
      assert.ok(evidence.sameInput && evidence.focus, 'claim preserves the input and its focus');
      assert.deepStrictEqual(evidence.selection, [2, 7], 'claim preserves input selection');
      assert.strictEqual(
        evidence.inputValue,
        'typed before activation',
        'pre-activation input value must survive claim',
      );

      // ---- S2 condition: toggle the declared boolean property. ----
      // The condition force leak is fixed (the condition refresh no longer
      // receives the numeric propsChanged value as `force`), so an unrelated
      // declared-property write must NOT re-create the condition node. This
      // leg still measures the branch-present write and reports it as
      // `condition-present-reorder-gap` regression evidence; the keyed-reorder
      // minimality assertion is taken after closing the branch, and the branch
      // path is then re-opened and asserted.
      const conditionOff = await page.evaluate(async () => {
        const scope = window as unknown as {
          __s3: {
            records: Array<{ type: string }>;
            initialList: HTMLLIElement[];
            reset: () => void;
          };
          __oeProbe?: { snapshot: () => Record<string, number> };
        };
        const s3 = scope.__s3;
        const host = document.querySelector('proof-shadow')! as HTMLElement & { open: boolean };
        const shadow = host.shadowRoot!;
        s3.reset();
        host.open = false;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const after = [...shadow.querySelectorAll('#shadow-list li')];
        return {
          gone: shadow.querySelector('#shadow-condition') === null,
          listSame:
            after.length === s3.initialList.length &&
            after.every((item) => s3.initialList.includes(item as HTMLLIElement)),
          mutationTypes: [...new Set(s3.records.map((record) => record.type))],
          mutationCount: s3.records.length,
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
      });
      assert.strictEqual(conditionOff.gone, true, 'condition branch removed');
      assert.strictEqual(conditionOff.listSame, true, 'condition toggle kept the list entries');
      assert.strictEqual(
        conditionOff.mutationTypes.every((kind) => kind === 'childList'),
        true,
        `condition removal must only emit childList, saw ${conditionOff.mutationTypes.join(',')}`,
      );
      assert.ok(conditionOff.mutationCount <= 2, 'condition removal is a bounded childList');

      // ---- S2 keyed list: reorder only through the declared non-primitive
      // property (A5 boundary unchanged; no new seed channel). ----
      const reorder = await page.evaluate(async () => {
        const scope = window as unknown as {
          __s3: {
            records: Array<{ type: string; added: Node[]; removed: Node[] }>;
            initialList: HTMLLIElement[];
            initialChildren: Node[];
            reset: () => void;
          };
          __oeProbe?: { snapshot: () => Record<string, number> };
        };
        const s3 = scope.__s3;
        const host = document.querySelector('proof-shadow')! as HTMLElement & {
          items: Array<{ id: string; label: string }>;
        };
        const shadow = host.shadowRoot!;
        const list = shadow.querySelector('#shadow-list')!;
        const before = [...list.querySelectorAll('li')];
        s3.reset();
        const items = host.items;
        host.items = [items[2]!, items[0]!, items[1]!];
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const after = [...list.querySelectorAll('li')];
        const initialChildren = new Set(s3.initialChildren);
        const touched = new Set<Node>();
        for (const record of s3.records) {
          for (const node of [...record.added, ...record.removed]) touched.add(node);
        }
        return {
          order: after.map((item) => item.textContent),
          keys: after.map((item) => item.getAttribute('data-key')),
          sameObjects:
            after.length === s3.initialList.length &&
            new Set(after).size === after.length &&
            after.every((item) => s3.initialList.includes(item as HTMLLIElement)),
          sameAsBefore:
            before.length === after.length && before.every((item, i) => after[i] === item),
          mutationTypes: [...new Set(s3.records.map((record) => record.type))],
          mutationCount: s3.records.length,
          foreignNodes: [...touched].filter((node) => !initialChildren.has(node)).length,
          foreignDetails: [...touched]
            .filter((node) => !initialChildren.has(node))
            .map((node) => ({
              name: node.nodeName,
              type: node.nodeType,
              text: (node.textContent ?? '').slice(0, 24),
              parent: node.parentNode?.nodeName ?? null,
            })),
          initialChildrenCount: initialChildren.size,
          recordCount: s3.records.length,
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
      });
      assert.strictEqual(reorder.sameObjects, true, 'keyed reorder kept entry objects');
      assert.deepStrictEqual(reorder.order, ['C', 'A', 'B'], 'keyed reorder reached the DOM');
      assert.deepStrictEqual(reorder.keys, ['c', 'a', 'b']);
      assert.strictEqual(
        reorder.mutationTypes.every((kind) => kind === 'childList'),
        true,
        `keyed reorder must only emit childList, saw ${reorder.mutationTypes.join(',')}`,
      );
      assert.strictEqual(
        reorder.foreignNodes,
        0,
        `keyed reorder created/removed no nodes: ${JSON.stringify({
          detail: reorder.foreignDetails,
          initialChildrenCount: reorder.initialChildrenCount,
          recordCount: reorder.recordCount,
          mutationTypes: reorder.mutationTypes,
        })}`,
      );
      assert.ok(
        reorder.mutationCount >= 1 && reorder.mutationCount <= 12,
        `keyed reorder mutation count out of bound: ${reorder.mutationCount}`,
      );

      const conditionOn = await page.evaluate(async () => {
        const scope = window as unknown as {
          __s3: {
            records: Array<{ type: string }>;
            initialList: HTMLLIElement[];
            reset: () => void;
          };
          __oeProbe?: { snapshot: () => Record<string, number> };
        };
        const s3 = scope.__s3;
        const host = document.querySelector('proof-shadow')! as HTMLElement & { open: boolean };
        const shadow = host.shadowRoot!;
        s3.reset();
        host.open = true;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const after = [...shadow.querySelectorAll('#shadow-list li')];
        return {
          text: shadow.querySelector('#shadow-condition')?.textContent,
          listSame:
            after.length === s3.initialList.length &&
            after.every((item) => s3.initialList.includes(item as HTMLLIElement)),
          mutationTypes: [...new Set(s3.records.map((record) => record.type))],
          mutationCount: s3.records.length,
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
      });
      assert.strictEqual(conditionOn.text, 'open');
      assert.strictEqual(conditionOn.listSame, true, 'condition re-add kept the list entries');
      assert.strictEqual(
        conditionOn.mutationTypes.every((kind) => kind === 'childList'),
        true,
        `condition insert must only emit childList, saw ${conditionOn.mutationTypes.join(',')}`,
      );
      assert.ok(conditionOn.mutationCount <= 2, 'condition insert is a bounded childList');

      // ---- No leak: repeat reorder+toggle, then teardown/reconnect. ----
      const cycles = await page.evaluate(async () => {
        const scope = window as unknown as {
          __s3: {
            records: Array<{ type: string }>;
            initialList: HTMLLIElement[];
            reset: () => void;
          };
          __oeProbe?: { snapshot: () => Record<string, number> };
        };
        const s3 = scope.__s3;
        const host = document.querySelector('proof-shadow')! as HTMLElement & {
          items: Array<{ id: string; label: string }>;
          open: boolean;
        };
        const shadow = host.shadowRoot!;
        const settle = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        for (let cycle = 0; cycle < 2; cycle++) {
          const items = host.items;
          host.items = [items[1]!, items[2]!, items[0]!];
          await settle();
          host.open = !host.open;
          await settle();
          host.open = !host.open;
          await settle();
        }
        const list = [...shadow.querySelectorAll('#shadow-list li')];
        return {
          count: list.length,
          sameObjects:
            list.length === s3.initialList.length &&
            list.every((item) => s3.initialList.includes(item as HTMLLIElement)),
          condition: shadow.querySelector('#shadow-condition')?.textContent,
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
      });
      assert.strictEqual(cycles.count, 3, 'repeated updates do not duplicate list entries');
      assert.strictEqual(cycles.sameObjects, true, 'repeated updates keep entry identity');
      assert.strictEqual(cycles.condition, 'open');

      // Observed-gap diagnostic (reported, not fixed/asserted): with the
      // condition branch PRESENT, an unrelated declared-property write also
      // re-evaluates the sibling condition slot. Capture its real mutation
      // shape so the report is reproducible from this run, then continue.
      const conditionPresentGap = await page.evaluate(async () => {
        const scope = window as unknown as {
          __s3: {
            records: Array<{ type: string; added: Node[]; removed: Node[] }>;
            reset: () => void;
          };
        };
        const s3 = scope.__s3;
        const host = document.querySelector('proof-shadow')! as HTMLElement & {
          items: Array<{ id: string; label: string }>;
        };
        s3.reset();
        const items = host.items;
        host.items = [items[2]!, items[0]!, items[1]!];
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const touched = new Set<Node>();
        let recreatedConditionNodes = 0;
        for (const record of s3.records) {
          for (const node of [...record.added, ...record.removed]) {
            touched.add(node);
            if (node.nodeName === 'P') recreatedConditionNodes++;
          }
        }
        return {
          mutationCount: s3.records.length,
          mutationTypes: [...new Set(s3.records.map((record) => record.type))],
          recreatedConditionNodes,
          conditionStillPresent: host.shadowRoot!.querySelector('#shadow-condition') !== null,
        };
      });

      // Leave a non-default order before teardown so the reconnect-order
      // observation distinguishes "retained" from "fresh default" instead of
      // accidentally landing on A,B,C.
      const preTeardown = await page.evaluate(async () => {
        const host = document.querySelector('proof-shadow')! as HTMLElement & {
          items: Array<{ id: string; label: string }>;
        };
        const items = host.items;
        host.items = [items[1]!, items[2]!, items[0]!];
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
          order: [...host.shadowRoot!.querySelectorAll('#shadow-list li')].map(
            (entry) => entry.textContent,
          ),
        };
      });

      const teardown = await page.evaluate(async () => {
        const scope = window as unknown as {
          __oeProbe?: { snapshot: () => Record<string, number> };
        };
        const host = document.querySelector('proof-shadow')! as HTMLElement & {
          dispose: (detachOwnedNodes?: boolean) => void;
        };
        const settle = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        host.dispose(true);
        await settle();
        const afterDispose = {
          listGone: host.shadowRoot!.querySelector('#shadow-list') === null,
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
        host.remove();
        document.body.append(host);
        await settle();
        const reconnect = [...host.shadowRoot!.querySelectorAll('#shadow-list li')];
        return {
          afterDispose,
          reconnectCount: reconnect.length,
          reconnectTexts: reconnect.map((item) => item.textContent),
          reconnectKeys: reconnect.map((item) => item.getAttribute('data-key')),
          probe: scope.__oeProbe ? scope.__oeProbe.snapshot() : null,
        };
      });
      assert.strictEqual(teardown.afterDispose.listGone, true, 'dispose(true) removed the root');
      assert.strictEqual(teardown.reconnectCount, 3, 'reconnect mounts one list, not a duplicate');
      // Recorded shell semantics (clarified in
      // docs/architecture/m09-generated-element-shell.md): after explicit
      // dispose(true) + reconnect the retained instance is recreated and setup
      // re-runs, while declared properties/attributes stay host/platform state
      // on the element node (B,C,A here), so this proof asserts the
      // no-duplicate DOM resource fact, not a fresh-default order.
      // Subscription accounting below still proves the old connection's
      // subscriptions are closed.
      assert.deepStrictEqual([...teardown.reconnectTexts].sort(), ['A', 'B', 'C']);
      assert.deepStrictEqual([...teardown.reconnectKeys].sort(), ['a', 'b', 'c']);

      // The force-leak fix pinned at the packed-artifact level: while the
      // condition branch is present, an unrelated declared-property write must
      // not re-create its node (the branch identity and presence survive).
      assert.strictEqual(
        conditionPresentGap.recreatedConditionNodes,
        0,
        'an unrelated declared-property write must not re-create the condition node',
      );
      assert.strictEqual(
        conditionPresentGap.conditionStillPresent,
        true,
        'the condition branch stays present through the unrelated write',
      );

      // Probe is an optional LOCAL diagnostic. If the packed shell and the
      // proof resolve different observability instances, report unavailable
      // instead of inventing subscription counts.
      type ProbeCounts = Record<string, number> | null;
      const liveSubscriptions = (probe: ProbeCounts): number | null =>
        probe === null ? null : (probe.subscriptions ?? 0) - (probe.unsubscribed ?? 0);
      const claimProbe = evidence.probe as ProbeCounts;
      const reorderProbe = reorder.probe as ProbeCounts;
      const cyclesProbe = cycles.probe as ProbeCounts;
      const disposeProbe = teardown.afterDispose.probe as ProbeCounts;
      const reconnectProbe = teardown.probe as ProbeCounts;
      const probeUsable =
        claimProbe !== null &&
        ((claimProbe.subscriptions ?? 0) > 0 || (claimProbe.owners ?? 0) > 0);
      if (probeUsable) {
        assert.ok(
          liveSubscriptions(reorderProbe) === liveSubscriptions(claimProbe),
          'reorder must not grow live subscriptions',
        );
        assert.ok(
          liveSubscriptions(cyclesProbe) === liveSubscriptions(claimProbe),
          'update cycles must not grow live subscriptions',
        );
        assert.strictEqual(
          liveSubscriptions(disposeProbe),
          0,
          'dispose(true) closes live subscriptions',
        );
        assert.ok(
          liveSubscriptions(reconnectProbe) === liveSubscriptions(claimProbe),
          'reconnect opens the same subscription baseline, not a leak',
        );
      }
      const probeLine = probeUsable
        ? `probe liveSubs claim=${liveSubscriptions(claimProbe)} cycles=${liveSubscriptions(cyclesProbe)} dispose=${liveSubscriptions(disposeProbe)} reconnect=${liveSubscriptions(reconnectProbe)}`
        : 'probe unavailable (separate packed-shell instance or no counters)';

      const { mismatchEvidence, controlEvidence } = await assertPackedShadowMismatch({
        page,
        shadowBrowser,
        serverOrigin,
      });
      console.log(
        `PASS ${type.name()} ${shadowBrowser.version()} (packed, LOCAL): shadow generated S3 SSR->claim bytes, ` +
          `0 claim mutations, pre-activation input, source map ${shadowMapEvidence.matchingSegments}/${shadowMapEvidence.totalSegments} authored segments; ` +
          `S2 reorderMutations=${reorder.mutationCount} conditionMutations=${conditionOff.mutationCount}/${conditionOn.mutationCount}; ` +
          `condition-present-reorder-gap={mutations:${conditionPresentGap.mutationCount},types:${conditionPresentGap.mutationTypes.join('+')},conditionNodes:${conditionPresentGap.recreatedConditionNodes},present:${conditionPresentGap.conditionStillPresent}}; ` +
          `pre-teardown-order=${preTeardown.order.join(',')} dispose-reconnect-order=${teardown.reconnectTexts.join(',')}; ` +
          `mismatch=${mismatchEvidence.errorCode} mismatchMutations=${mismatchEvidence.mutationCount} ` +
          `mismatchControlMutations=${controlEvidence.mutationCount} mismatchRetryLive=${mismatchEvidence.retriedConditionGone}; prop-seed refusal/retry; ${probeLine}`,
      );
    } finally {
      await shadowBrowser.close();
    }
  }
}
